import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const run = (...args) => execFileSync(process.execPath, [cli, ...args, '--demo', '--json'], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
});
const search = (...args) => JSON.parse(run('search', ...args));

test('CLI opts into thread matches and returns a usable message offset', () => {
  const query = 'trip GPX';
  assert.equal(search(query).total, 0);
  assert.equal(search(query, '--match', 'message').total, 0);
  const { sessions, total } = search(query, '--match', 'thread', '--source', 'claude', '--project', 'Atlas');
  assert.equal(total, 1);
  const [hit] = sessions;
  assert.equal(hit.matchOffset, 1);
  const message = JSON.parse(run('show', hit.id)).messages[hit.matchOffset];
  assert.equal(message.id, hit.matchId);
  assert.match(message.text, /GPX/);
  assert.equal(search(query, '--match', 'thread', '--project', 'Orbit').total, 0);
});

test('CLI pages through conversations and rejects invalid search options', () => {
  const { sessions, total } = search('--limit', '2');
  const page = search('--limit', '1', '--offset', '1');
  assert.equal(page.total, total);
  assert.deepEqual(page.sessions.map(row => row.id), [sessions[1].id]);
  assert.throws(() => search('--offset', '1.5'), /nonnegative integer for --offset/);
  assert.throws(() => search('--match', 'any'), /--match message/);
  assert.throws(() => run('show', sessions[0].id, '--match', 'thread'), /--match does not apply/);
});
