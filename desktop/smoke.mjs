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
  for (const client of ['codex','claude']) {
    const file = join(cwd,'.'+client,client === 'claude' ? 'settings.json' : 'hooks.json');
    const entry = JSON.parse(readFileSync(file,'utf8')).hooks.SessionStart[0].hooks[0];
    const cmd = entry.command.replace('--hecue-restore=' + client,'--hecue-restore=' + client + ' --hecue-smoke');
    const win = platform === 'win32';
    const system = win && join(env.SystemRoot,'System32');
    const powershell = entry.shell === 'powershell';
    const shell = !win ? '/bin/sh' : powershell ? join(system,'WindowsPowerShell','v1.0','powershell.exe') : join(system,'cmd.exe');
    const args = !win ? ['-c',cmd] : powershell ? ['-NoProfile','-NonInteractive','-Command',cmd] : ['/d','/s','/c','"'+cmd+'"'];
    const options = {
      env:{...env,HECUE_HOME:join(cwd,'.hecue')},cwd,windowsHide:true,windowsVerbatimArguments:win && !powershell,
      stdio:'pipe', input:JSON.stringify(event), encoding:'utf8', timeout:5000, killSignal:'SIGKILL',
    };
    const launches = () => readdirSync(home).filter(name => name.startsWith('hecue-isolated-')).length;
    const before = launches();
    const hook = spawnSync(shell,args,options);
    let value;
    try { value = JSON.parse(hook.stdout); } catch {}
    if (hook.status !== 0 || !value?.hookSpecificOutput?.additionalContext?.includes('Background message · 灯塔')) {
      const failure = hook.error?.code || (hook.status !== 0 ? 'exit ' + hook.status :
        !hook.stdout ? 'no output' : !value ? 'invalid JSON' : value.smoke ||
        (value.hookSpecificOutput ? 'incorrect text' : 'no context'));
      const detail = hook.stderr?.match(/FullyQualifiedErrorId\s*:\s*([a-zA-Z0-9.]+)/)?.[1] ||
        (hook.stderr ? 'stderr present' : 'no stderr');
      if (process.env.GITHUB_ACTIONS) console.error('::error::Desktop smoke failed at startup hook · ' + client + ' · ' + failure + ' · ' + detail + ' · launches ' + (launches()-before));
      if (powershell && process.env.GITHUB_ACTIONS) {
        // Separate shell startup and standard stream problems from a
        // missing rule. Report only counts, never the input or output.
        const input = ['--hecue-restore=claude','--hecue-smoke'];
        const direct = spawnSync(executable,input,{...options,env:{...options.env,ELECTRON_NO_ATTACH_CONSOLE:'1'}});
        const probe = (script,opts=options) => {
          const count = launches();
          const r = spawnSync(shell,[...args.slice(0,-1),script],opts);
          r.started = launches()-count;
          return r;
        };
        const ps = probe("[Console]::Write('test'); [Console]::Write([Console]::In.ReadToEnd())");
        const piped = probe("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $env:ELECTRON_NO_ATTACH_CONSOLE='1'; & '" +
          executable.replaceAll("'","''") + "' " + input.join(' ') + " | Out-String");
        const trace = "$ErrorActionPreference='Stop'; [Console]::Error.Write('a'); " + cmd.replace('$app.WaitForExit()',
          "[Console]::Error.Write('b'); $app.WaitForExit(); [Console]::Error.Write('c'); exit $app.ExitCode");
        const start = probe(trace,{...options,timeout:15000});
        const node = probe("& '" + process.execPath.replaceAll("'","''") + "' --version");
        const cmdfile = join(cwd,'fixture.cmd');
        const {writeFileSync} = await import('node:fs');
        writeFileSync(cmdfile,'@echo off\r\nset "ELECTRON_NO_ATTACH_CONSOLE=1"\r\n"'+executable+'" '+input.join(' ')+'\r\n');
        const batch = probe("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); & '" + cmdfile.replaceAll("'","''") + "'");
        const read = probe("$event=[Console]::In.ReadToEnd(); [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $env:ELECTRON_NO_ATTACH_CONSOLE='1'; $event | & '" +
          executable.replaceAll("'","''") + "' " + input.join(' ') + " | Out-String");
        const summary = r => [r.error?.code ?? r.status,r.stdout?.length,r.stderr?.length,r.started ?? 0,
          r.stdout?.includes('灯塔') ? 'utf8' : r.stdout?.includes('Background') ? 'ascii' : 'none'].join('/');
        console.error('::notice::Hook checks direct, console, pipeline, process, node, batch, read · ' +
          [direct,ps,piped,start,node,batch,read].map(summary).join(' · '));
      }
      throw new Error('Desktop restore hook failed');
    }
  }
  console.log('Passed desktop import, QR pairing, mock login, background TLS sync, arrival, preview and a new session hook.',
    env.HECUE_TEST_BRIDGE ? 'Via local WebSocket bridge.' : 'Via local TCP.');
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
