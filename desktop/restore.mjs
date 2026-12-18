// The hook itself never receives a project label, token or transcript on its
// command line. Each rule is local to the archive, even after pairing.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, isAbsolute, dirname } from 'node:path';
import { restoreConfig, restoreHook } from '../src/restore-hook.mjs';
import { sources } from '../src/store.mjs';

const key = 'desktopRestoreV1';
const maxSettingsBytes = 1024 * 1024;
const read = store => JSON.parse(store.setting(key) || '[]');
const save = (store, rules) => store.set(key,JSON.stringify(rules));
function check(ok, issue = 'settings') {
  if (!ok) throw Object.assign(new Error('Cannot configure restore'),{issue});
}
const object = x => x && typeof x === 'object' && !Array.isArray(x);

export function hookFile(source, home, env = {}) {
  check(sources.includes(source));
  const dir = source === 'codex' ? env.CODEX_HOME : source === 'claude' ? env.CLAUDE_CONFIG_DIR : null;
  if (dir) check(isAbsolute(dir));
  return join(dir || join(home, '.' + source), source === 'claude' ? 'settings.json' : 'hooks.json');
}

export function entryFor(source, exe, platform = process.platform) {
  check(sources.includes(source));
  check(!/[\x00-\x1f\x7f]/.test(exe) && !exe.includes('/AppTranslocation/'),'move');
  const arg = '--hecue-restore=' + source;
  let command;
  if (platform === 'win32') {
    check(!/["%!`$&|<>^]/.test(exe),'move');
    // Windows Electron otherwise redirects inherited pipes to the parent
    // console. Set this only for the command shell that invokes the hook.
    // PowerShell treats GUI programs as asynchronous. Pipe the event
    // directly to the child and return one UTF-8 JSON line, without
    // converting messages through the console's legacy code page or
    // waiting for unrelated Chromium subprocesses.
    command = source === 'codex'
      ? 'set "ELECTRON_NO_ATTACH_CONSOLE=1" && "' + exe + '" ' + arg
      : [
        "$env:ELECTRON_NO_ATTACH_CONSOLE='1'",
        '$p=[Diagnostics.Process]::new()', '$s=$p.StartInfo',
        "$s.FileName='" + exe.replaceAll("'","''") + "'", "$s.Arguments='" + arg + "'",
        '$s.UseShellExecute=$false', '$s.CreateNoWindow=$true',
        '$s.RedirectStandardInput=$true', '$s.RedirectStandardOutput=$true',
        '$s.StandardOutputEncoding=[Text.Encoding]::UTF8', '[void]$p.Start()',
        '[Console]::OpenStandardInput().CopyTo($p.StandardInput.BaseStream)',
        '$p.StandardInput.BaseStream.Close()',
        '$bytes=[Text.Encoding]::UTF8.GetBytes($p.StandardOutput.ReadLine())',
        '[Console]::OpenStandardOutput().Write($bytes,0,$bytes.Length)', '$p.Dispose()',
      ].join('; ');
  } else {
    command = "'" + exe.replaceAll("'", "'\\''") + "' " + arg;
  }
  const {config} = restoreConfig(source,command);
  const [entry] = Object.values(config.hooks)[0];
  if (platform === 'win32' && source === 'claude') entry.hooks[0].shell = 'powershell';
  return entry;
}

function load(file) {
  const parent = lstatSync(dirname(file),{throwIfNoEntry:false});
  check(parent?.isDirectory() && !parent.isSymbolicLink(),'client');
  const info = lstatSync(file,{throwIfNoEntry:false});
  if (!info) return null;
  check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size <= maxSettingsBytes);
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(file));
}

function configure(file, source, entry, previous) {
  const original = load(file);
  const config = original === null ? {} : JSON.parse(original);
  check(object(config));
  const cursor = source === 'cursor';
  const event = cursor ? 'sessionStart' : 'SessionStart';
  if (cursor) {
    if (config.version === undefined) config.version = 1;
    check(config.version === 1);
  }
  if (!Object.hasOwn(config,'hooks')) config.hooks = {};
  check(object(config.hooks));
  const list = Object.hasOwn(config.hooks,event) ? config.hooks[event] : [];
  check(Array.isArray(list));
  const next = list.filter(item => !previous || !isDeepStrictEqual(item,previous));
  if (entry) {
    // An edited command belongs to the user. Never replace it or append a
    // second startup hook which could disclose the same history twice.
    check(!next.some(item => JSON.stringify(item).includes('--hecue-restore=')),'conflict');
    next.push(entry);
  } else if (next.length === list.length) return;
  if (isDeepStrictEqual(list,next)) return;
  if (next.length) config.hooks[event] = next;
  else delete config.hooks[event];
  // Formatting and the new entry can push a valid input past the read
  // limit. Never write a configuration that this app cannot reopen.
  const serialized = JSON.stringify(config,null,2) + '\n';
  check(Buffer.byteLength(serialized) <= maxSettingsBytes);
  const temp = file + '.hecue-' + randomUUID();
  try {
    writeFileSync(temp,serialized,{flag:'wx',mode:0o600});
    check(load(file) === original,'conflict');
    renameSync(temp,file);
  } finally { rmSync(temp,{force:true}); }
}

// A hook runs even in unapproved folders. Reject UNC paths before realpath
// can contact a remote share on behalf of the client.
export function localWorkspacePath(path, platform = process.platform) {
  return typeof path === 'string' && !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(path) &&
    (platform === 'win32' ? /^[a-z]:[\\/]/i.test(path) : path.startsWith('/'));
}

function directory(path) {
  check(localWorkspacePath(path));
  const real = realpathSync.native(path);
  check(localWorkspacePath(real) && lstatSync(real).isDirectory());
  return real;
}

export function enableRestore(store, {source,project,remoteOnly,folder,file,exe,confirmedRoot}) {
  check(sources.includes(source) && typeof remoteOnly === 'boolean' && typeof project === 'string' &&
    store.status().projects.includes(project) && !/[\u202a-\u202e\u2066-\u2069]/.test(project));
  const root = directory(folder);
  // The directory shown in the native confirmation may have been replaced
  // by a link while the user was reviewing it.
  if (confirmedRoot !== undefined) check(root === confirmedRoot,'conflict');
  const rules = read(store);
  const prior = rules.find(r => r.source === source);
  check(!prior || prior.file === file,'conflict');
  const entry = entryFor(source,exe);
  const others = rules.filter(r => r.source !== source || r.root !== root);
  check(others.length < 64);
  configure(file,source,entry,prior?.entry);
  for (const other of others) if (other.source === source) other.entry = entry;
  save(store,[...others,{id:randomUUID(),source,project,remoteOnly,root,file,entry}]);
}

export function disableRestore(store, id) {
  const rules = read(store);
  const target = rules.find(r => r.id === id);
  check(target);
  const next = rules.filter(r => r !== target);
  // Revoke access even when a user or an editor has changed the settings.
  save(store,next);
  if (!next.some(r => r.source === target.source)) {
    try { configure(target.file,target.source,null,target.entry); }
    catch { return 'cleanup'; }
  }
}

export function sessionResponse(store, source, payload) {
  if (!sources.includes(source) || !object(payload)) return null;
  const roots = source === 'cursor' ? payload.workspace_roots : [payload.cwd];
  if (!Array.isArray(roots) || roots.length !== 1) return null;
  let root;
  try { root = directory(roots[0]); } catch { return null; }
  const rule = read(store).find(r => r.source === source && r.root === root);
  return rule ? restoreHook(store,source,payload,rule) : null;
}

export function attachRestore(win, page, store, home, dialog) {
  const contents = win.webContents;
  const visible = () => !win.isDestroyed() && win.isVisible() && contents.getURL() === page;
  let busy = false;
  const status = issue => ({issue,rules:read(store).map(({id,source,project,root,remoteOnly}) =>
    ({id,source,project,folder:root,remoteOnly}))});
  contents.ipc.handle('hecue:restore',async (event,request) => {
    if (!visible() || busy || event.senderFrame !== contents.mainFrame || !object(request)) return;
    const {action,zh,source,project,remoteOnly,id} = request;
    if (action === 'list') return status();
    const t = (en,cn) => zh ? cn : en;
    busy = true;
    try {
      const enable = action === 'enable';
      check(enable || action === 'disable');
      let folder,file;
      if (enable) {
        check(sources.includes(source) && store.status().projects.includes(project) &&
          typeof remoteOnly === 'boolean' && !/[\u202a-\u202e\u2066-\u2069]/.test(project));
        file = hookFile(source,home,process.env);
        const pick = await dialog.showOpenDialog(win,{
          title:t('Choose the exact workspace for new chats','选择启动新对话的工作目录'),
          properties:['openDirectory'],
        });
        if (pick.canceled || !visible()) return status();
        folder = directory(pick.filePaths[0]);
        check(folder !== directory(home) && dirname(folder) !== folder);
      }
      const target = enable ? {project,root:folder,file} : read(store).find(r=>r.id===id);
      check(target);
      const detail = [target.project,target.root,target.file,'',enable
        ? (remoteOnly ? t('Received messages only.','仅恢复从其他设备收到的消息。') :
          t('Local and received messages.','包括本地和从其他设备收到的消息。')) +
          t(' A startup hook will pass recent excerpts to the AI client in this folder. Its model provider may receive them. This replaces any existing Hecue rule here.',
            '将在本机写入启动钩子。此目录的新对话会收到最近的历史片段，模型服务商也可能收到。将替换此工具在本目录的旧规则。')
        : t('This stops future restoration. Previously shared excerpts remain in existing chats.',
          '将停止今后的自动恢复。已交给 AI 的片段仍保留在原对话里。')].join('\n');
      const {response} = await dialog.showMessageBox(win,{
        message:enable ? t('Enable automatic context for this folder?','为这个目录开启自动恢复？') :
          t('Disable automatic context for this folder?','关闭这个目录的自动恢复？'),
        detail, defaultId:0,cancelId:0,buttons:[t('Cancel','取消'),enable?t('Enable','开启'):t('Disable','关闭')],
      });
      if (response !== 1 || !visible()) return status();
      if (!enable) return status(disableRestore(store,id));
      enableRestore(store,{source,project,remoteOnly,folder,file,exe:process.execPath,confirmedRoot:target.root});
      return status('enabled');
    } catch (error) { return status(error.issue || 'settings'); }
    finally { busy = false; }
  });
}
