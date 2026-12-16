import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants, accessSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'package.json')));
const cli = join(root, 'src', 'cli.mjs');

test('hecue ships its executable and demos with matching package metadata', () => {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json')));
  for (const entry of [manifest, lock, lock.packages['']]) {
    assert.equal(entry.name, 'hecue');
    assert.equal(entry.version, manifest.version);
  }
  for (const entry of [manifest, lock.packages['']]) {
    assert.deepEqual(Object.keys(entry.bin), ['hecue']);
    assert.equal(join(root, entry.bin.hecue), cli);
  }
  assert.match(readFileSync(cli, 'utf8'), /^#!\/usr\/bin\/env node\r?\n/);
  if (process.platform !== 'win32') accessSync(cli, constants.X_OK);
  assert.equal(manifest.scripts.demo, 'node src/cli.mjs demo');
  assert.equal(manifest.scripts.setup, 'node src/cli.mjs setup');
  for (const script of ['setup', 'demo', 'demo:sync', 'build:demo']) {
    const [, path] = manifest.scripts[script].split(' ');
    assert.ok(manifest.files.includes(path.split('/')[0]), path + ' is missing from package files');
    assert.ok(statSync(join(root, path)).isFile());
  }
  assert.ok(statSync(join(root, 'src', 'demo.mjs')).isFile());
});

test('Hecue help, demo and isolated home selection work from the CLI', t => {
  const home = mkdtempSync(join(tmpdir(), 'hecue-brand-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const run = args => execFileSync(process.execPath, args, {
    env, cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  // Fail before opening SQLite if the platform didn't honor the temporary home.
  assert.equal(run(['-p', 'require("node:os").homedir()']), home);
  const help = run([cli, '--help']);
  assert.equal(help.split('\n')[0].trim(), 'Hecue ' + manifest.version);
  assert.match(help, /\bhecue demo\b/);
  assert.match(help, /\bhecue setup\b/);
  for (const key of ['HECUE_HOME', 'HECUE_KEY', 'HECUE_TOKEN']) assert.ok(help.includes(key));
  assert.equal(run([cli, '--version']), manifest.version);
  assert.equal(JSON.parse(run([cli, 'status', '--demo'])).demo, true);
  assert.deepEqual(readdirSync(home), []);
  const status = (...args) => JSON.parse(run([cli, 'status', ...args])).path;
  assert.equal(status(), join(home, '.hecue', 'history.sqlite'));
  env.HECUE_HOME = join(home, 'separate store');
  assert.equal(status(), join(env.HECUE_HOME, 'history.sqlite'));
  const explicit = join(home, 'explicit');
  assert.equal(status('--home', explicit), join(explicit, 'history.sqlite'));
});
