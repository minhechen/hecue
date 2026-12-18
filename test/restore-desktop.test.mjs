import assert from 'node:assert/strict';
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import test from 'node:test';
import {
  attachRestore, disableRestore, enableRestore, entryFor, hookFile, localWorkspacePath, sessionResponse,
} from '../desktop/restore.mjs';
import { eventFor, openRestoreReader, openStore } from '../src/store.mjs';

const config = file => JSON.parse(readFileSync(file,'utf8'));
const event = (source, folder) => source === 'cursor'
  ? { hook_event_name:'sessionStart', workspace_roots:[folder], conversation_id:'fresh' }
  : { hook_event_name:'SessionStart', source:'startup', cwd:folder, session_id:'fresh' };
const text = response => response?.additional_context ?? response?.hookSpecificOutput?.additionalContext;

// Use a synthetic profile and inert executable path. Never consult the
// developer's tool settings or invoke commands from a generated hook.
function fixture(t, source = 'codex') {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(),'hecue-restore-profile-')));
  const path = join(home,'archive.sqlite');
  const store = openStore(path);
  const reader = openRestoreReader(path);
  t.after(() => {
    reader.close();
    store.close();
    rmSync(home,{recursive:true,force:true});
  });
  const folder = join(home,'Orbit workspace');
  const other = join(home,'Other');
  const nested = join(folder,'sub');
  const file = hookFile(source,home);
  for (const dir of [nested,other,dirname(file)]) mkdirSync(dir,{recursive:true});
  const exe = join(home,'Example App','Hecue');
  const options = { source, project:'Orbit', remoteOnly:false, folder, file, exe };
  const rules = () => JSON.parse(reader.setting('desktopRestoreV1') || '[]');
  const enable = overrides => enableRestore(store,{ ...options,...overrides });
  const response = (root=folder, extra) => sessionResponse(reader,source,{ ...event(source,root), ...extra });
  const messages = {source:source==='codex' ? 'claude' : 'codex', device:'Example', project:'Orbit'};
  const add = (session,text,age) => ({
    session,text,role:'user',at:new Date(Date.now()-age*1000).toISOString(),
  });
  store.add([add('local','local design',2)],messages);
  store.insert(eventFor(add('remote','remote design',3),messages));
  store.add([add('private','other project',1)],{...messages,project:'Atlas'});
  return {home,store,reader,folder,other,nested,file,exe,rules,enable,response};
}

for (const source of ['codex','claude','cursor']) {
  test(source + ' restores only an approved folder and project on a new session, preserving unrelated hooks', t => {
    const {home,store,reader,folder,other,nested,file,exe,rules,enable,response} = fixture(t,source);
    const name = source==='cursor' ? 'sessionStart' : 'SessionStart';
    const earlier = {command:'existing startup'};
    const original = { theme:'dark', hooks:{[name]:[earlier], Stop:[{command:'existing capture'}]} };
    if (source==='cursor') original.version = 1;
    writeFileSync(file,JSON.stringify(original));
    assert.equal(response(),null);
    enable({remoteOnly:true});
    const [rule] = rules();
    assert.equal(rule.source,source);
    assert.equal(rule.root,folder);
    assert.equal(rule.remoteOnly,true);
    const updated = config(file);
    assert.deepEqual(updated.hooks[name],[earlier,entryFor(source,exe)]);
    assert.doesNotMatch(JSON.stringify(updated),/Orbit workspace|local design|remote design|other project/);
    const context = response(folder,{project:'Atlas',remoteOnly:false});
    assert.match(text(context),/remote design/);
    assert.doesNotMatch(text(context),/local design|other project/);
    assert.equal(source==='cursor' ? context.hookSpecificOutput : context.additional_context,undefined);
    for (const root of [home,other,nested,'relative',null,join(home,'missing')]) assert.equal(response(root),null);
    for (const otherSource of ['codex','claude','cursor'].filter(s => s!==source)) {
      assert.equal(sessionResponse(reader,otherSource,event(otherSource,folder)),null);
    }
    assert.equal(response(folder,{source:'resume'}),null);
    assert.equal(response(folder,{agent_id:'nested'}),null);
    if (source==='cursor') {
      for (const roots of [[],[folder,other],[folder,folder],folder,undefined]) {
        assert.equal(response(folder,{workspace_roots:roots}),null);
      }
    }
    assert.equal(disableRestore(store,rule.id),undefined);
    assert.equal(response(),null);
    assert.deepEqual(config(file),original);
  });
}

test('multiple folders share a single hook, updates retire old grants and removal is exact', t => {
  const {store,folder,other,file,exe,rules,enable,response} = fixture(t);
  enable();
  const [original] = rules();
  assert.match(text(response()),/local design/);
  enable({project:'Atlas',folder:other});
  assert.equal(config(file).hooks.SessionStart.length,1);
  const otherRule = rules().find(rule => rule.root===other);
  assert.match(text(response(other)),/other project/);
  const moved = exe + ' updated';
  enable({remoteOnly:true,exe:moved});
  assert.equal(rules().length,2);
  assert.equal(rules().some(rule => rule.id===original.id),false);
  assert.throws(() => disableRestore(store,original.id));
  assert.deepEqual(config(file).hooks.SessionStart,[entryFor('codex',moved)]);
  assert.match(text(response()),/remote design/);
  disableRestore(store,rules().find(rule => rule.root===folder).id);
  assert.equal(response(),null);
  assert.match(text(response(other)),/other project/);
  assert.deepEqual(config(file).hooks.SessionStart,[entryFor('codex',moved)]);
  disableRestore(store,otherRule.id);
  assert.equal(response(other),null);
  assert.equal(config(file).hooks.SessionStart,undefined);
});

test('configuration paths and executable arguments handle both platforms without exposing the project', t => {
  const {home} = fixture(t);
  const alt = join(home,'alternate');
  assert.equal(hookFile('codex',home),join(home,'.codex','hooks.json'));
  assert.equal(hookFile('claude',home),join(home,'.claude','settings.json'));
  assert.equal(hookFile('cursor',home),join(home,'.cursor','hooks.json'));
  assert.equal(hookFile('claude',home,{CLAUDE_CONFIG_DIR:alt}),join(alt,'settings.json'));
  assert.equal(hookFile('codex',home,{CODEX_HOME:alt}),join(alt,'hooks.json'));
  assert.throws(() => hookFile('codex',home,{CODEX_HOME:'relative'}));
  assert.throws(() => hookFile('other',home));
  const posix = entryFor('codex',"/Example App/It's Hecue",'darwin');
  assert.equal(posix.hooks[0].command,"'/Example App/It'\\''s Hecue' --hecue-restore=codex");
  const win = "C:\\Example App\\It's here\\Hecue.exe";
  assert.equal(entryFor('codex',win,'win32').hooks[0].command,'set "ELECTRON_NO_ATTACH_CONSOLE=1" && "' + win + '" --hecue-restore=codex');
  assert.equal(entryFor('claude',win,'win32').hooks[0].shell,'powershell');
  assert.equal(entryFor('claude',win,'win32').hooks[0].timeout,15);
  assert.equal(entryFor('cursor',win,'win32').timeout,15);
  assert.equal(entryFor('codex',win,'win32').hooks[0].timeout,5);
  assert.equal(posix.hooks[0].timeout,5);
  const ps = entryFor('cursor',win,'win32').command;
  assert.ok(ps.endsWith("& 'C:\\Example App\\It''s here\\hecue-restore.cmd' cursor"));
  assert.ok(ps.includes('UTF8Encoding'));
  for (const bad of ['a\nb','a%PATH%','a"b','a$b','a|b','a!b']) {
    assert.throws(() => entryFor('cursor',bad,'win32'),{issue:'move'});
  }
  assert.throws(() => entryFor('codex','/tmp/AppTranslocation/ID/Hecue','darwin'),{issue:'move'});
});

test('malformed or conflicting configuration is never overwritten or granted access', t => {
  const {folder,file,rules,enable,response} = fixture(t,'cursor');
  for (const overrides of [{source:'unknown'}, {project:'orbit'}, {remoteOnly:1}, {folder:'relative'}, {folder:file}]) {
    assert.throws(() => enable(overrides));
    assert.equal(existsSync(file),false);
  }
  assert.throws(() => enable({file:join(folder,'missing','hooks.json')}),{issue:'client'});
  for (const bad of ['not JSON','[]','{"version":2}','{"hooks":null}','{"hooks":{"sessionStart":{}}}',
    '{"hooks":{"sessionStart":[{"command":"mine --hecue-restore=cursor"}]}}', ' '.repeat(1024*1024 + 1)]) {
    writeFileSync(file,bad);
    assert.throws(() => enable());
    assert.equal(readFileSync(file,'utf8'),bad);
    assert.equal(response(),null);
    assert.deepEqual(rules(),[]);
  }
});

test('edited settings survive retries and revocation even if the file cannot be parsed', t => {
  const {store,file,other,rules,enable,response} = fixture(t,'claude');
  enable();
  const [rule] = rules();
  const anotherFile = join(other,'settings.json');
  assert.throws(() => enable({file:anotherFile}),{issue:'conflict'});
  assert.equal(existsSync(anotherFile),false);
  const changed = config(file);
  changed.hooks.SessionStart[0].hooks[0].timeout += 1;
  writeFileSync(file,JSON.stringify(changed));
  assert.throws(() => enable(),{issue:'conflict'});
  disableRestore(store,rule.id);
  assert.equal(response(),null);
  assert.deepEqual(config(file),changed);
  writeFileSync(file,'{}');
  enable();
  writeFileSync(file,'unfinished edits');
  assert.equal(disableRestore(store,rules()[0].id),'cleanup');
  assert.equal(readFileSync(file,'utf8'),'unfinished edits');
  assert.equal(response(),null);
});

test('a new hook cannot make the UTF-8 settings file too large to reopen', t => {
  const {file,rules,enable} = fixture(t);
  const original = JSON.stringify({note:'字'.repeat(Math.floor((1024*1024-64)/3))});
  assert.ok(Buffer.byteLength(original)<1024*1024);
  writeFileSync(file,original);
  assert.throws(() => enable(),{issue:'settings'});
  assert.equal(readFileSync(file,'utf8'),original);
  assert.deepEqual(rules(),[]);
});

test('Windows workspace checks reject UNC and device paths without a filesystem lookup', () => {
  for (const path of ['C:\\Work\\Demo','d:/Work/Demo']) assert.equal(localWorkspacePath(path,'win32'),true);
  for (const path of ['\\\\example.invalid\\share','//example.invalid/share',
    '\\\\?\\UNC\\example.invalid\\share','\\\\.\\pipe\\test','\\rooted','C:relative',
    'relative','C:\\folder\r','D:/Workspace\u202e',null]) {
    assert.equal(localWorkspacePath(path,'win32'),false);
  }
});

test('swapping the selected directory during confirmation cannot authorize a different workspace', async t => {
  const {home,folder,other,store,file,rules} = fixture(t,'cursor');
  let invoke;
  const page = 'http://127.0.0.1:50000/';
  const frame = {};
  const win = { isVisible:() => true, isDestroyed:() => false,
    webContents:{ mainFrame:frame, getURL:() => page, ipc:{handle(name,fn) { invoke = fn; }} } };
  attachRestore(win,page,store,home,{
    async showOpenDialog() { return {canceled:false,filePaths:[folder]}; },
    async showMessageBox() {
      renameSync(folder,folder+' moved');
      symlinkSync(other,folder,process.platform==='win32' ? 'junction' : 'dir');
      return {response:1};
    },
  });
  const result = await invoke({senderFrame:frame},{action:'enable',source:'cursor',project:'Orbit',remoteOnly:true});
  assert.equal(result.issue,'conflict');
  assert.deepEqual(rules(),[]);
  assert.equal(existsSync(file),false);
});

test('refuses shared config files or linked parent directories and never follows a retargeted workspace', t => {
  const {home,folder,other,file,rules,enable,response} = fixture(t);
  const target = join(other,'hooks.json');
  writeFileSync(target,'{}');
  linkSync(target,file);
  assert.throws(() => enable(),{issue:'settings'});
  unlinkSync(file);
  if (process.platform!=='win32') {
    symlinkSync(target,file);
    assert.throws(() => enable(),{issue:'settings'});
    unlinkSync(file);
  }
  const alias = join(home,'alias');
  const link = destination => symlinkSync(destination,alias,process.platform==='win32' ? 'junction' : 'dir');
  link(other);
  assert.throws(() => enable({file:join(alias,'hooks.json')}),{issue:'client'});
  assert.equal(readFileSync(target,'utf8'),'{}');
  assert.deepEqual(rules(),[]);
  unlinkSync(alias);
  link(folder);
  enable({folder:alias});
  assert.match(text(response(alias)),/local design/);
  unlinkSync(alias);
  link(other);
  assert.equal(response(alias),null);
});

test('only a visible main frame can request a rule and both picker and confirmation must agree', async t => {
  const {home,folder,file,store,rules,response} = fixture(t,'cursor');
  const page = 'http://127.0.0.1:50000/';
  const frame = {};
  let invoke, visible = true, url = page, selection, accepted = false, confirmations = 0;
  const win = { isVisible:() => visible, isDestroyed:() => false,
    webContents:{ mainFrame:frame, getURL:() => url,
      ipc:{ handle(name,fn) { assert.equal(name,'hecue:restore'); invoke = fn; } } } };
  const dialog = {
    async showOpenDialog() { return {canceled:!selection,filePaths:[selection]}; },
    async showMessageBox(_,opts) {
      confirmations++;
      assert.equal(opts.defaultId,0);
      assert.equal(opts.cancelId,0);
      for (const value of [folder,file,'Orbit']) assert.ok(opts.detail.includes(value));
      return {response:accepted ? 1 : 0};
    },
  };
  attachRestore(win,page,store,home,dialog);
  const request = {action:'enable',source:'cursor',project:'Orbit',remoteOnly:false};
  const run = (senderFrame=frame,data=request) => invoke({senderFrame},data);
  assert.equal(await run({}),undefined);
  visible = false;
  assert.equal(await run(),undefined);
  visible = true;
  url += 'demo';
  assert.equal(await run(),undefined);
  url = page;
  for (selection of [undefined,home,parse(home).root]) await run();
  assert.equal(confirmations,0);
  selection = folder;
  await run();
  assert.equal(confirmations,1);
  assert.equal(existsSync(file),false);
  assert.deepEqual(rules(),[]);
  accepted = true;
  const result = await run();
  assert.equal(result.issue,'enabled');
  assert.equal(result.rules[0].folder,folder);
  assert.ok(!JSON.stringify(result).includes('--hecue-restore'));
  assert.match(text(response()),/local design/);
  const revoke = {action:'disable',id:result.rules[0].id};
  accepted = false;
  await run(frame,revoke);
  assert.match(text(response()),/local design/);
  accepted = true;
  await run(frame,revoke);
  assert.equal(response(),null);
});
