import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { attachDrive, createDrive } from '../desktop/drive.mjs';
import { openStore } from '../src/store.mjs';

const setting = 'desktopDriveV1';
const direct = 'directPairV1';
function fixture(t) {
  const path = mkdtempSync(join(tmpdir(), 'hecue-drive-'));
  const vault = new Map(), stores = [], drives = [];
  const storage = {
    async isAsyncEncryptionAvailable() { return true; },
    async encryptStringAsync(text) {
      const id = randomBytes(32);
      vault.set(id.toString('base64'), text);
      return id;
    },
    async decryptStringAsync(id) { return { result: vault.get(id.toString('base64')) }; },
  };
  function open(store = openStore(), options) {
    if (!stores.includes(store)) stores.push(store);
    const drive = createDrive(store, storage, { interval: 60000, ...options });
    drives.push(drive);
    return { drive, store };
  }
  t.after(async () => {
    await Promise.all(drives.map(drive => drive.close()));
    for (const store of stores) store.close();
    rmSync(path, { force: true, recursive: true, maxRetries: 3 });
  });
  return { path, root: join(path, 'hecue-v1'), storage, open, vault };
}

function add(store, text) {
  store.add([{ session: text, role: 'user', text }], { source: 'codex', project: 'fixture' });
}

async function copy(drive) {
  let value;
  const result = await drive.run('copy', { copy: key => { value = key; } });
  assert.equal(result.issue, null);
  assert.match(value, /^hecue-[\w-]{43}$/);
  return value;
}

async function idle(drive) {
  for (let i = 0; i < 200 && drive.status().busy; i++) await sleep(10);
  assert.equal(drive.status().busy, false);
}

test('a private folder transfers encrypted local chats and deletions without overlapping app sessions', async t => {
  const { path, root, open, vault } = fixture(t);
  const a = open(), earlier = open();
  add(a.store, 'Private Alpha transcript');
  add(earlier.store, 'Received on another channel');
  a.store.insert(earlier.store.outbound()[0]);
  assert.deepEqual(await a.drive.run('create', { path }), { active: true, busy: false, issue: null });
  const code = await copy(a.drive);
  const saved = a.store.setting(setting);
  const { key } = JSON.parse(vault.get(saved));
  assert.ok(!saved.includes(path) && !saved.includes(key));
  const files = readdirSync(root);
  assert.equal(files.filter(file => file.endsWith('.hecue')).length, 1);
  for (const file of files) {
    const data = readFileSync(join(root, file));
    for (const sensitive of [key, code, Buffer.from(key, 'base64url'), Buffer.from(code.slice(6), 'base64url'),
      'Private Alpha transcript', 'Received on another channel']) assert.ok(!data.includes(sensitive));
  }
  await a.drive.close();
  const b = open();
  add(b.store, 'Private Beta transcript');
  assert.equal((await b.drive.run('join', { path, code })).issue, null);
  assert.equal(b.store.status().messages, 2);
  assert.equal(b.store.sessions({ q: 'another channel' }).total, 0);
  assert.equal((await open().drive.run('join', { path, code })).active, false);
  const selector = { id: b.store.sessions({ q: 'Alpha' }).sessions[0].id };
  b.store.deleteSelection(selector, b.store.previewDeletion(selector).fingerprint);
  await b.drive.run();
  await b.drive.close();
  const resumed = open(a.store);
  await idle(resumed.drive);
  assert.equal(a.store.sessions({ q: 'Alpha' }).total, 0);
  assert.equal(a.store.sessions({ q: 'Beta' }).total, 1);
  assert.equal((await resumed.drive.run('stop')).active, false);
  assert.equal(a.store.setting(setting), 'null');
  assert.equal(a.store.status().messages, 2);
  const before = readdirSync(root);
  add(a.store, 'After stop');
  await resumed.drive.run();
  assert.deepEqual(readdirSync(root), before);
});

test('an invalid, obsolete or expired setup key cannot authorize any publication', async t => {
  const { path, root, open } = fixture(t);
  let time = Date.now();
  const a = open(undefined, { now: () => time }), b = open(undefined, { now: () => time });
  await a.drive.run('create', { path });
  const old = await copy(a.drive), current = await copy(a.drive);
  add(b.store, 'Private data');
  assert.equal((await b.drive.run('create', { path })).issue, 'existing');
  for (const code of [undefined, 'plaintext', old]) {
    assert.equal((await b.drive.run('join', { path, code })).issue, 'key');
  }
  time += 86400000;
  assert.equal((await b.drive.run('join', { path, code: current })).issue, 'expired');
  assert.equal(b.store.setting(setting), undefined);
  assert.equal(readdirSync(root).filter(name => name.endsWith('.hecue')).length, 0);
});

test('folder identity is checked on every sync and missing drives are never recreated', async t => {
  const { path, root, open } = fixture(t);
  const { drive, store } = open();
  await drive.run('create', { path });
  add(store, 'Do not publish');
  renameSync(root, root + '-moved');
  assert.equal((await drive.run()).issue, 'folder');
  mkdirSync(root);
  writeFileSync(join(root, 'Hecue.folder'), Buffer.alloc(32));
  assert.equal((await drive.run()).issue, 'folder');
  assert.deepEqual(readdirSync(root), ['Hecue.folder']);
});

test('a replacement invitation arriving during OS approval cannot be consumed by an old key', async t => {
  const { path, open, storage } = fixture(t);
  const a = open(), b = open();
  await a.drive.run('create', { path });
  const stale = await copy(a.drive);
  let fresh;
  storage.isAsyncEncryptionAvailable = async () => {
    fresh = await copy(a.drive);
    return true;
  };
  assert.equal((await b.drive.run('join', { path, code: stale })).issue, 'key');
  storage.isAsyncEncryptionAvailable = async () => true;
  assert.equal((await b.drive.run('join', { path, code: fresh })).issue, null);
});

test('a locked OS key store fails closed on setup and on restart', async t => {
  const { path, storage, open } = fixture(t);
  const { drive, store } = open();
  storage.isAsyncEncryptionAvailable = async () => false;
  assert.equal((await drive.run('create', { path })).issue, 'locked');
  assert.deepEqual(readdirSync(path), []);
  storage.isAsyncEncryptionAvailable = async () => true;
  await drive.run('create', { path });
  await drive.close();
  storage.isAsyncEncryptionAvailable = async () => false;
  const resumed = open(store);
  await idle(resumed.drive);
  assert.equal(resumed.drive.status().issue, 'locked');
  assert.equal((await resumed.drive.run('stop')).active, false);
});

test('an active or concurrently enrolled peer excludes drive sync and vice versa', async t => {
  const { path, open, storage } = fixture(t);
  const { drive, store } = open();
  store.set(direct, 'paired');
  assert.equal((await drive.run('create', { path })).issue, 'paired');
  store.set(direct, 'null');
  assert.notEqual(drive.status().issue, 'paired');
  storage.isAsyncEncryptionAvailable = async () => {
    store.set(direct, 'paired');
    return true;
  };
  assert.equal((await drive.run('create', { path })).issue, 'paired');
  assert.deepEqual(readdirSync(path), []);
  store.set(direct, 'null');
  assert.ok(store.replaceSetting(setting, undefined, 'sealed', direct));
  assert.ok(!store.replaceSetting(direct, 'null', 'paired', setting));
  assert.ok(store.replaceSetting(setting, 'sealed', 'null'));
  assert.ok(store.replaceSetting(direct, 'null', 'paired', setting));
  assert.ok(!store.replaceSetting(setting, 'null', 'sealed', direct));
});

test('stop and close wait for a running exchange without starting overlapping work', async t => {
  for (const operation of ['stop', 'close']) {
    const { path, open } = fixture(t);
    const blocked = Promise.withResolvers(), started = Promise.withResolvers();
    let calls = 0;
    const { drive } = open(undefined, { interval: 10, exchange: async () => {
      calls++;
      started.resolve();
      await blocked.promise;
    } });
    const run = drive.run('create', { path });
    await started.promise;
    assert.equal((await drive.run()).issue, 'busy');
    const end = operation === 'stop' ? drive.run('stop') : drive.close();
    blocked.resolve();
    await Promise.all([run, end]);
    await sleep(40);
    assert.equal(calls, 1);
    assert.equal(drive.status().active, operation === 'close');
  }
});

test('folder and clipboard permissions stay within an explicit visible desktop action', async t => {
  const { path, open } = fixture(t);
  const { drive } = open();
  let handle, visible = false, clipboard = '', reads = 0, confirm = false;
  const page = 'http://127.0.0.1:1234/';
  const mainFrame = {};
  const webContents = { mainFrame, getURL: () => page, ipc: { handle: (_, handler) => { handle = handler; } } };
  attachDrive({ webContents, isVisible: () => visible, isDestroyed: () => false }, page, drive, {
    clipboard: { readText() { reads++; return clipboard; }, writeText(value) { clipboard = value; } },
    dialog: {
      showOpenDialog: async () => ({ filePaths: [path] }),
      showMessageBox: async () => ({ response: Number(confirm) }),
    },
  });
  const request = action => handle({ senderFrame: mainFrame }, action, false);
  await request('join');
  visible = true;
  await handle({ senderFrame: {} }, 'join', false);
  assert.equal(reads, 0);
  await request('create');
  assert.deepEqual(readdirSync(path), []);
  confirm = true;
  await request('create');
  assert.equal(clipboard, '');
  const result = await request('copy');
  assert.match(clipboard, /^hecue-/);
  assert.equal(reads, 0);
  assert.deepEqual(result, { active: true, busy: false, issue: null });
});
