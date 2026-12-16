import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { syncStore } from '../src/sync-store.mjs';

const preference = 'desktopDriveV1';
const peer = 'directPairV1';
const marker = 'Hecue.folder';
const invitation = 'Hecue.invitation';
const day = 86400000;
const privateFile = { mode: 0o600, flag: 'wx' };
const active = value => value !== undefined && value !== 'null';
const fail = issue => { throw Object.assign(new Error('Folder setup failed'), { issue }); };
const proof = key => createHmac('sha256', Buffer.from(key, 'base64url')).update('Hecue folder v1').digest();

async function readSmall(path, expected) {
  if (!(await lstat(path)).isFile()) fail('folder');
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== expected) fail('folder');
    const buffer = Buffer.alloc(expected);
    if ((await handle.read(buffer)).bytesRead !== expected) fail('folder');
    return buffer;
  } finally {
    await handle.close();
  }
}

async function directory(target) {
  if (!isAbsolute(target) || await realpath(target) !== target) fail('folder');
  const root = join(target, 'hecue-v1');
  if (!(await lstat(root)).isDirectory()) fail('folder');
  return root;
}

async function verify({ target, key }) {
  const root = await directory(target);
  if (!(await readSmall(join(root, marker), 32)).equals(proof(key))) fail('folder');
  return root;
}

// A fresh 256-bit transfer key wraps the archive key. Neither key goes to
// the drive in plaintext. The expiry is authenticated inside the envelope.
async function invite(root, key, now) {
  const secret = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, iv);
  const expires = Buffer.alloc(8);
  expires.writeBigUInt64BE(BigInt(now + day));
  const box = Buffer.concat([iv, cipher.update(expires), cipher.update(Buffer.from(key, 'base64url')),
    cipher.final(), cipher.getAuthTag()]);
  const path = join(root, invitation);
  const temp = path + '.' + randomBytes(16).toString('hex') + '.tmp';
  await writeFile(temp, box, privateFile);
  try {
    await rename(temp, path); // A new invitation replaces the previous one.
  } finally {
    await unlink(temp).catch(() => {});
  }
  return 'hecue-' + secret.toString('base64url');
}

function secretFrom(code) {
  if (typeof code !== 'string' || !/^hecue-[\w-]{43}$/.test(code)) fail('key');
  const secret = Buffer.from(code.slice(6), 'base64url');
  if (secret.toString('base64url') !== code.slice(6)) fail('key');
  return secret;
}

async function redeem(root, code, now) {
  const secret = secretFrom(code);
  const box = await readSmall(join(root, invitation), 68);
  const cipher = createDecipheriv('aes-256-gcm', secret, box.subarray(0, 12));
  cipher.setAuthTag(box.subarray(-16));
  let data;
  try {
    data = Buffer.concat([cipher.update(box.subarray(12, -16)), cipher.final()]);
  } catch {
    fail('key');
  }
  if (data.readBigUInt64BE() <= BigInt(now)) fail('expired');
  return data.subarray(8).toString('base64url');
}

export function createDrive(store, storage, { now = Date.now, exchange = syncStore, interval = 8000 } = {}) {
  let saved = store.setting(preference);
  let link, timer, pending, issue, closed = false;

  function status() {
    const paired = !closed && active(store.setting(peer));
    return { active: active(saved), busy: Boolean(pending), issue: paired ? 'paired' : issue || null };
  }

  function check() {
    if (closed || store.setting(preference) !== saved || active(store.setting(peer))) fail('paired');
  }

  async function enroll(path, code) {
    check();
    if (active(saved)) fail('paired');
    const target = await realpath(path);
    const joining = code !== undefined;
    const root = joining ? await directory(target) : join(target, 'hecue-v1');
    const key = joining ? await redeem(root, code, now()) : randomBytes(32).toString('base64url');
    const config = { target, key };
    if (joining) await verify(config);
    let sealed;
    try {
      if (!await storage.isAsyncEncryptionAvailable()) fail('locked');
      sealed = (await storage.encryptStringAsync(JSON.stringify(config))).toString('base64');
    } catch {
      fail('locked');
    }
    check();
    if (joining) {
      // Keychain consent can take time. A newer invitation might have arrived
      // while we were waiting. Do not consume it using a superseded key.
      if (await redeem(await directory(target), code, now()) !== key) fail('key');
      check();
      // Consume on the local replica. Offline copies and backups can still
      // retain an invitation, so treat even a used code as a password.
      await unlink(join(root, invitation));
    } else {
      try {
        await mkdir(root, { mode: 0o700 });
      } catch (error) {
        if (error.code === 'EEXIST') fail('existing');
        throw error;
      }
      await writeFile(join(root, marker), proof(key), privateFile);
    }
    check();
    if (!store.replaceSetting(preference, saved, sealed, peer)) fail('paired');
    saved = sealed;
    link = config;
  }

  async function work(action, { path, code, copy }) {
    if (action === 'stop') {
      if (active(saved) && !store.replaceSetting(preference, saved, 'null')) fail('paired');
      link = undefined;
      saved = store.setting(preference);
      return;
    }
    if (action === 'create' || action === 'join') {
      if (action === 'join') secretFrom(code);
      await enroll(path, action === 'join' ? code : undefined);
    }
    if (!active(saved)) return;
    check();
    if (!link) {
      try {
        if (!await storage.isAsyncEncryptionAvailable()) fail('locked');
        const { result } = await storage.decryptStringAsync(Buffer.from(saved, 'base64'));
        const { target, key } = JSON.parse(result);
        link = { target, key };
      } catch {
        fail('locked');
      }
    }
    // Never recreate a missing mount or silently sync into a different drive.
    const root = await verify(link);
    check();
    if (action === 'copy') {
      const token = await invite(root, link.key, now());
      check();
      copy(token);
      return;
    }
    await exchange(store, link);
  }

  async function run(action = 'sync', options = {}) {
    if (closed) return status();
    if (pending) {
      if (action !== 'stop') return { ...status(), issue: 'busy' };
      await pending.catch(() => {});
      return run('stop');
    }
    clearTimeout(timer);
    pending = work(action, options);
    try {
      await pending;
      issue = null;
    } catch (error) {
      // Peer presence is derived live in status(). Never latch the block
      // after another Hecue process disconnects its peer.
      issue = error.issue === 'paired' ? 'busy' : error.issue || 'folder';
    } finally {
      pending = undefined;
      // A locked Keychain must not prompt repeatedly while the app is hidden.
      if (!closed && active(saved) && issue !== 'locked') {
        timer = setTimeout(() => run(), issue ? 30000 : interval).unref();
      }
    }
    return status();
  }
  async function close() {
    closed = true;
    clearTimeout(timer);
    await pending?.catch(() => {});
  }
  if (active(saved)) run();
  return { status, run, close };
}

// Paths, credentials and clipboard contents never pass through the dashboard.
export function attachDrive(win, page, drive, { dialog, clipboard }) {
  const contents = win.webContents;
  const visible = () => !win.isDestroyed() && win.isVisible() && contents.getURL() === page;
  let choosing = false;
  contents.ipc.handle('hecue:drive', async (event, action, zh) => {
    if (event.senderFrame !== contents.mainFrame || contents.getURL() !== page) return;
    if (action === 'status') return drive.status();
    if (!visible() || choosing || typeof zh !== 'boolean') return;
    choosing = true;
    try {
      const state = drive.status();
      if (!state.active && state.issue === 'paired') return state;
      if (action === 'sync') return await drive.run();
      if (action === 'copy') return await drive.run('copy', { copy: token => {
        if (!visible()) fail('folder');
        clipboard.writeText(token);
      } });
      const stop = action === 'stop';
      if (!stop && !['create', 'join'].includes(action)) return;
      let path, code;
      if (!stop) {
        if (action === 'join') {
          code = clipboard.readText().trim();
          secretFrom(code);
        }
        const selection = await dialog.showOpenDialog(win, {
          title: zh ? '选择两台电脑已同步的文件夹' : 'Choose a folder already synced on both computers',
          properties: ['openDirectory', 'createDirectory'],
        });
        if (selection.canceled || !visible()) return drive.status();
        [path] = selection.filePaths;
      }
      const message = stop ? (zh ? '停止本机的文件夹同步？' : 'Stop folder sync on this computer?')
        : (zh ? '开启加密文件夹同步？' : 'Enable encrypted folder sync?');
      const detail = stop
        ? (zh ? '移除本机的同步密钥。已保存的消息、网盘文件和其他设备的设置都会保留。'
          : 'Remove the key on this computer. Saved chats, drive files and other devices stay unchanged.')
        : join(path, 'hecue-v1') + '\n\n' + (zh
          ? '上传本机已导入、已收集及今后保存的消息，接收其他设备上传的消息。删除操作会双向同步。仅使用你自己的私有文件夹。'
          : 'Upload existing and future chats imported or captured here, and receive chats from the other computer. Deletions sync both ways. Use only your own private folder.');
      const confirm = stop ? (zh ? '停止同步' : 'Stop sync') : (zh ? '开启同步' : 'Enable sync');
      const { response } = await dialog.showMessageBox(win, {
        message, detail, buttons: [zh ? '取消' : 'Cancel', confirm], cancelId: 0, defaultId: 0,
      });
      return response === 1 && visible() ? await drive.run(action, { path, code }) : drive.status();
    } catch (error) {
      return { ...drive.status(), issue: error.issue || 'folder' };
    } finally {
      choosing = false;
    }
  });
}
