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
  if (platform === 'win32') env.SystemRoot = process.env.SystemRoot;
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
  console.log('Passed desktop import, search, QR image pairing, mock login settings and background TLS sync after closing the window.',
    env.HECUE_TEST_BRIDGE ? 'Via local WebSocket bridge.' : 'Via local TCP.');
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
