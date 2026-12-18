import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));

test('demo-sync runs a two-way exchange and MCP search in disposable homes', t => {
  const root = mkdtempSync(join(tmpdir(), 'hecue demo test '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const env = {
    HOME: root, USERPROFILE: root, TEMP: root, TMP: root, TMPDIR: root,
    HECUE_HOME: join(root, 'unused'), HECUE_KEY: 'invalid-example', HECUE_TOKEN: 'unused-example',
  };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {
    cwd: root, env, encoding: 'utf8', timeout: 30000,
  });

  assert.match(run('--help').stdout, /hecue demo-sync/);
  const { status, stdout, stderr } = run('demo-sync');
  assert.equal(status, 0, stderr);
  assert.doesNotMatch(stdout + stderr, /ExperimentalWarning|invalid-example|unused-example/);
  assert.match(stdout, /Desktop · MCP search_history\("offline"\)\r?\nLaptop · Codex · How should we search offline\?/);
  assert.match(stdout, /Laptop · MCP search_history\("offline"\)/);
  assert.match(stdout, /Desktop · Cursor · Can offline search handle Chinese text\?/);
  assert.match(stdout, /Laptop · Codex · Store an offline index on each device\./);
  assert.match(stdout, /Orbit · Codex prompt and reply included/);
  assert.match(stdout, /Atlas · No context returned/);
  assert.match(stdout, /Both devices agree\. Temporary data removed\./);

  for (const args of [['--home', env.HECUE_HOME], ['--watch'], ['exchange']]) {
    const rejected = run('demo-sync', ...args);
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /takes no arguments or options/);
  }
  assert.deepEqual(readdirSync(root), []);
});
