import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { platform, arch } = process;
const build = join(import.meta.dirname, 'dist', 'Hecue-' + platform + '-' + arch);
const executable = join(build, platform === 'darwin' ? 'Hecue.app/Contents/MacOS/Hecue' : 'Hecue.exe');
if (!existsSync(executable)) throw new Error('Build a native desktop package before running smoke.');

const home = mkdtempSync(join(tmpdir(), 'hecue-desktop-'));
try {
  const env = {
    HOME: home, USERPROFILE: home, HECUE_HOME: join(home, 'archive'),
    TEMP: home, TMP: home, TMPDIR: home, APPDATA: home, LOCALAPPDATA: home,
  };
  if (platform === 'win32') {
    for (const name of ['SystemDrive','ProgramFiles','ProgramData','CommonProgramFiles','ProgramFiles(x86)',
      'CommonProgramFiles(x86)','ProgramW6432','PATHEXT','OS','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS']) {
      if (process.env[name]) env[name] = process.env[name];
    }
    env.SystemRoot = env.WINDIR = process.env.SystemRoot;
    env.ComSpec = join(env.SystemRoot,'System32','cmd.exe');
    env.PATH = join(env.SystemRoot,'System32');
  }
  if (process.env.HECUE_TEST_BRIDGE) env.HECUE_TEST_BRIDGE = process.env.HECUE_TEST_BRIDGE;
  const result = spawnSync(executable, ['--hecue-smoke', '--user-data-dir=' + home], {
    env, cwd: home, windowsHide: true, stdio: 'ignore', timeout: 45000, killSignal: 'SIGKILL',
  });
  const dir = readdirSync(home).find(name => name.startsWith('hecue-isolated-'));
  const marker = dir && join(home, dir, 'progress');
  const stage = marker && existsSync(marker) ? readFileSync(marker, 'utf8') : 'startup';
  if (stage !== 'passed') {
    if (process.env.GITHUB_ACTIONS && /^[a-zA-Z ]{1,40}$/.test(stage)) {
      console.error('::error::Desktop smoke failed at ' + stage);
    }
    throw new Error('Desktop smoke failed at ' + stage);
  }
  if (result.status !== 0) throw new Error('Desktop did not close cleanly after smoke');
  const cwd = join(home,dir);
  const event = {hook_event_name:'SessionStart',source:'startup',session_id:'new-chat',cwd};
  // Run the commands actually written into the disposable settings, with
  // the smoke switch to keep all app state inside this temporary profile.
  for (const client of ['codex','claude','cursor']) {
    const file = join(cwd,'.'+client,client === 'claude' ? 'settings.json' : 'hooks.json');
    const {hooks} = JSON.parse(readFileSync(file,'utf8'));
    const cursor = client === 'cursor';
    const entry = cursor ? hooks.sessionStart[0] : hooks.SessionStart[0].hooks[0];
    const payload = cursor ? {hook_event_name:'sessionStart',conversation_id:'fresh',workspace_roots:[cwd]} : event;
    const cmd = entry.command + ' --hecue-smoke';
    const win = platform === 'win32';
    const system = win && join(env.SystemRoot,'System32');
    const powershell = win && client !== 'codex';
    const shell = !win ? '/bin/sh' : powershell ? join(system,'WindowsPowerShell','v1.0','powershell.exe') : join(system,'cmd.exe');
    const args = !win ? ['-c',cmd] : powershell ? ['-NoProfile','-NonInteractive','-Command',cmd] : ['/d','/s','/c','"'+cmd+'"'];
    const options = {
      env:{...env,HECUE_HOME:join(cwd,'.hecue')},cwd,windowsHide:true,windowsVerbatimArguments:win && !powershell,
      stdio:'pipe', input:JSON.stringify(payload), encoding:'utf8', timeout:entry.timeout*1000, killSignal:'SIGKILL',
    };
    const launches = () => readdirSync(home).filter(name => name.startsWith('hecue-isolated-')).length;
    const before = launches();
    const start = performance.now();
    const hook = spawnSync(shell,args,options);
    const duration = Math.round(performance.now()-start);
    if (process.env.GITHUB_ACTIONS && duration > 4000) {
      console.log('::notice::Desktop startup · ' + client + ' · ' + duration + ' ms');
    }
    let value;
    try { value = JSON.parse(hook.stdout); } catch {}
    const text = cursor ? value?.additional_context : value?.hookSpecificOutput?.additionalContext;
    if (hook.status !== 0 || !text?.includes('Background message · 灯塔')) {
      const failure = hook.error?.code || (hook.status !== 0 ? 'exit ' + hook.status :
        !hook.stdout ? 'no output' : !value ? 'invalid JSON' : value.smoke ||
        (text ? 'incorrect text' : 'no context'));
      const detail = hook.stderr?.match(/FullyQualifiedErrorId\s*:\s*([a-zA-Z0-9.]+)/)?.[1] ||
        (hook.stderr ? 'stderr present' : 'no stderr');
      if (process.env.GITHUB_ACTIONS) console.error('::error::Desktop smoke failed at startup hook · ' + client + ' · ' + failure + ' · ' + detail + ' · launches ' + (launches()-before));
      throw new Error('Desktop restore hook failed');
    }
  }
  console.log('Passed desktop import, QR pairing, mock login, background TLS sync, arrival, preview and a new session hook.',
    env.HECUE_TEST_BRIDGE ? 'Via local WebSocket bridge.' : 'Via local TCP.');
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
