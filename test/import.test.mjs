import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hecue-input-'));
  const input = join(dir, 'input');
  mkdirSync(input);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const args = [cli, '--home', join(dir, 'archive')];
  const run = (...rest) => execFileSync(process.execPath, [...args, ...rest], {
    encoding: 'utf8', stdio: ['ignore','pipe','pipe'],
  });
  return { input, args, run };
}

test('namespaces distinguish unrelated exports with the same name without overriding native session IDs', t => {
  const { input, run } = setup(t);
  const file = join(input, 'chat.md');
  const load = name => run('import', 'cursor', file, '--project', 'Atlas', '--namespace', name);
  writeFileSync(file, '**User**\ntrip');
  assert.match(load('laptop'), /1 messages/);
  assert.match(load('laptop'), /0 messages/);
  writeFileSync(file, '**User**\nGPX');
  assert.match(load('desktop'), /1 messages/);
  assert.equal(JSON.parse(run('search', 'trip GPX', '--match', 'thread', '--json')).total, 0);
  writeFileSync(file, JSON.stringify({ role: 'user', id: '1', session_id: 'native', content: 'a message' }));
  assert.match(load('laptop'), /1 messages/);
  assert.match(load('desktop'), /0 messages/);
  assert.throws(() => load(' '), /--namespace/);
  assert.equal(JSON.parse(run('status')).sessions, 3);
});

test('a broken file does not stall a watch and is retried after repair', { timeout: 15000 }, async t => {
  const { input, args, run } = setup(t);
  const row = text => JSON.stringify({ type: 'user', message: { content: text } });
  const bad = join(input, 'a.jsonl');
  writeFileSync(bad, row('do not log this') + '\n' + row('\0'));
  writeFileSync(join(input, 'b.jsonl'), row('healthy'));
  const child = spawn(process.execPath, [...args, 'import', 'claude', input, '--project', 'Atlas',
    '--watch', '--interval', '1'], { stdio: ['ignore','pipe','pipe'] });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const lines = createInterface({ input: child.stdout });
  const closed = once(child, 'close');
  try {
    const nextLine = async () => (await once(lines, 'line', { signal: AbortSignal.timeout(6000) }))[0];
    assert.match(await nextLine(), /Imported: 1 messages from 1 files/);
    assert.equal(JSON.parse(run('status')).messages, 1);
    writeFileSync(bad, row('recovered'));
    assert.match(await nextLine(), /Imported: 1 messages from 1 files/);
  } finally {
    child.kill();
    await closed;
  }
  assert.match(errors, /Will retry .*a\.jsonl/);
  assert.doesNotMatch(errors, /do not log this/);
  assert.equal(JSON.parse(run('status')).messages, 2);
});
