import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { eventFor, openStore } from '../src/store.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const project = "项目 ??? >>> 🪐 / 'quoted' \"$HOME\" `echo hello` $(echo hi); %TEMP% & --home";
const encoded = '--project64=' + Buffer.from(project).toString('base64url');
const startup = { hook_event_name:'SessionStart', source:'startup', session_id:'fresh' };
const cursor = { hook_event_name:'sessionStart', conversation_id:'fresh' };

function profile(t) {
  const home = mkdtempSync(join(tmpdir(),'hecue-restore-cli-'));
  t.after(() => rmSync(home,{ recursive:true, force:true, maxRetries:3 }));
  const archive = join(home,'test archive');
  const env = { HOME:home, USERPROFILE:home, HECUE_HOME:archive, TEMP:home, TMP:home, TMPDIR:home };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  function run(args, event = '', expected = 0) {
    const input = typeof event === 'string' ? event : JSON.stringify(event);
    const result = spawnSync(process.execPath,['--no-warnings',cli,...args],{
      input, cwd:home, env, encoding:'utf8', windowsHide:true, timeout:10000,
    });
    assert.ifError(result.error);
    assert.equal(result.status,expected,result.stderr);
    return result;
  }
  return { home, file:join(archive,'history.sqlite'), run };
}

function seed(file) {
  const store = openStore(file);
  const row = (session,age) => ({
    session, role:'user', text:session + ' note', at:new Date(Date.now()-age*1000).toISOString(),
  });
  const options = { source:'codex', device:'Workstation', project };
  try {
    store.insert(eventFor(row('remote',3),options));
    store.add([row('local',2)],options);
    store.add([row('unrelated',1)],{ ...options,project:'Elsewhere' });
  } finally { store.close(); }
}

test('printing a fragment and starting a session without history create no archive or tool settings', t => {
  const { home,run } = profile(t);
  const { config } = JSON.parse(run(['restore-config','codex','--project',project]).stdout);
  assert.equal(config.hooks.SessionStart[0].hooks[0].command,'hecue restore codex ' + encoded);
  assert.deepEqual(JSON.parse(run(['restore','codex',encoded],startup).stdout),{});
  assert.deepEqual(readdirSync(home),[]);
});

test('generated startup commands keep shell syntax inside one base64url argument for all three tools', t => {
  const { file,run } = profile(t);
  seed(file);
  const before = readFileSync(file);
  for (const source of ['codex','claude','cursor']) {
    const { config } = JSON.parse(run(['restore-config',source,'--project',project,'--remote-only']).stdout);
    const isCursor = source === 'cursor';
    const [hook] = isCursor ? config.hooks.sessionStart : config.hooks.SessionStart[0].hooks;
    // Check the exact token list before running the CLI directly, without a shell.
    const tokens = hook.command.split(' ');
    assert.deepEqual(tokens,['hecue','restore',source,encoded,'--remote-only']);
    const event = { ...(isCursor ? cursor : startup), project:'Elsewhere', remoteOnly:false };
    const result = JSON.parse(run(tokens.slice(1),event).stdout);
    const text = isCursor ? result.additional_context : result.hookSpecificOutput.additionalContext;
    if (!isCursor) assert.equal(result.hookSpecificOutput.hookEventName,'SessionStart');
    assert.match(text,/remote note/);
    assert.doesNotMatch(text,/local note|unrelated note/);
  }
  const direct = run(['restore','claude','--project',project],startup);
  assert.match(JSON.parse(direct.stdout).hookSpecificOutput.additionalContext,/local note/);
  assert.deepEqual(readFileSync(file),before);
});

test('invalid configuration fails before creating a profile or printing a usable command', t => {
  const { home,run } = profile(t);
  for (const args of [['__proto__','--project',project],['codex'],['claude','--project',' '],
    ['cursor','--project','first\nsecond'],['codex','--project','x'.repeat(129)],['cursor',encoded]]) {
    const result = run(['restore-config',...args],'',1);
    assert.equal(result.stdout,'');
    assert.match(result.stderr,/Hecue:/);
  }
  assert.deepEqual(readdirSync(home),[]);
});

test('restore fails quietly on invalid labels and untrusted stdin without exposing input or history', t => {
  const { file,run } = profile(t);
  seed(file);
  const valid = ['restore','codex',encoded];
  const cases = [
    [['restore','codex'],startup],
    [['restore','unknown',encoded],startup],
    [['restore','codex',encoded + '='],startup],
    [['restore','codex','--project64=' + Buffer.from(project).toString('base64').replace(/=+$/,'')],startup],
    [[...valid,'--project',project],startup],
    [valid,{ ...startup,source:'resume' }],
    [valid,'{"private-payload":bad-json}'],
    [valid,{ ...startup,input:'private-payload' + 'x'.repeat(1024*1024) }],
  ];
  for (const [args,input] of cases) {
    const result = run(args,input);
    assert.deepEqual(JSON.parse(result.stdout),{});
    assert.doesNotMatch(result.stderr,/private|local note|remote note|unrelated note|项目/);
  }
});

test('the desktop pipe reader accepts UTF-8 events and enforces the same input bound', t => {
  const {home} = profile(t);
  const path = new URL('../src/restore-command.mjs',import.meta.url).href;
  const call = input => spawnSync(process.execPath, ['--input-type=module','-e',
    'import {readHookFd} from '+JSON.stringify(path)+';console.log(JSON.stringify(readHookFd(0)))'], {
    cwd:home,encoding:'utf8',input,windowsHide:true,timeout:5000,
  });
  const event = {...startup,cwd:'一个目录'};
  const ok = call(JSON.stringify(event));
  assert.equal(ok.status,0,ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout),event);
  const large = call(' '.repeat(1024*1024) + '{}');
  assert.match(large.stderr,/Too much input/);
});
