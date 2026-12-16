import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { openStore, eventFor, redact } from '../src/store.mjs';

const opts = { project:'Orchid', device:'Studio', source:'codex' };
const prompt = { session:'demo', role:'user', text:'中文检索 C++ "hello" 100% *', nativeId:'prompt' };
const answer = { session:'demo', role:'assistant', text:'Here is the example', nativeId:'reply' };
const memory = t => {
  const db = openStore();
  t.after(() => db.close());
  return db;
};

test('supports literal punctuation, multi-term, short and CJK substring searches', t => {
  const db = memory(t);
  db.add([prompt, answer], opts);
  for (const q of ['中文检', '检索', '文', 'C++', '"hello"', '100%', '*', 'HELLO 中文', 'is the example']) {
    const result = db.sessions({ q });
    assert.equal(result.total, 1, q);
    assert.equal(result.sessions[0].count, 2);
  }
  for (const q of ['OR 1=1', '%_', '中文 example', 'hello" or *']) assert.equal(db.sessions({ q }).total, 0);
  assert.throws(() => db.sessions({q: 'a'.repeat(513)}));
  assert.throws(() => db.sessions({q: Array.from({ length:25 }, (_,i) => i).join(' ')}));
});

test('dedup is stable across import attempts, retaining repeated prompts and ordering', t => {
  const db = memory(t);
  const rows = [prompt, answer, { ...prompt, nativeId:'again' }];
  assert.equal(db.add(rows, opts), 3);
  assert.equal(db.add(rows, opts), 0);
  const { id } = db.sessions().sessions[0];
  assert.deepEqual(db.conversation(id).messages.map(r => r.text), rows.map(r => r.text));
  assert.equal(db.conversation(id, {project:'Other'}), null);
  assert.equal(db.status().messages, 3);
  assert.equal(db.known().size, 3);
  const mirror = memory(t);
  for (const row of db.outbound()) mirror.insert(row);
  assert.deepEqual(mirror.sessions(), db.sessions());
  assert.deepEqual(mirror.outbound(), []);
});

test('one source session can be labeled in separate projects without mixing them', t => {
  const db = memory(t);
  db.add([prompt], opts);
  db.add([answer], { ...opts, project:'Atlas' });
  db.add([answer], { ...opts, source:'claude', device:'Laptop' });
  assert.equal(db.sessions().total, 3);
  assert.equal(db.sessions({ project:'Orchid', source:'codex', device:'Studio' }).total, 1);
  assert.equal(db.sessions({ q:'中文', project:'Atlas' }).total, 0);
  const first = eventFor(prompt, opts);
  assert.throws(() => db.insert({ ...first, id:'f'.repeat(64), project:'Atlas' }), /Conflicting/);
  assert.throws(() => db.insert({ ...first, role:'developer' }));
  assert.throws(() => db.insert({ ...first, id: [first.id] }));
  assert.equal(db.status().messages, 3);
});

test('common secret patterns are masked ahead of indexing and replication', t => {
  const db = memory(t);
  const canary = 'samplevalue12345678900123456';
  for (const s of ['api_key=', 'HECUE_KEY=', 'Bearer ', 'sk-', 'github_pat_', 'access_token: ']) {
    assert.equal(redact(s + canary).includes(canary), false);
  }
  db.add([{ ...prompt, text: 'Example\n-----BEGIN PRIVATE KEY-----\n' + canary + '\n-----END PRIVATE KEY-----' }], opts);
  assert.equal(db.sessions({ q:canary }).total, 0);
  assert.ok(!db.outbound()[0].text.includes(canary));
});

test('a failed import rolls the file back completely', t => {
  const db = memory(t);
  assert.throws(() => db.add([prompt, { ...answer, role:'tool' }], opts));
  assert.equal(db.status().messages, 0);
  assert.equal(db.sessions({q:'中文检索'}).total, 0);
});

test('CLI directory import, preview, recall and show remain local to the selected home', t => {
  const folder = mkdtempSync(join(tmpdir(),'hecue-import-'));
  t.after(() => rmSync(folder, {recursive:true, force:true}));
  const home = join(folder,'device');
  const cli = fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
  const run = (...args) => execFileSync(process.execPath,[cli,...args,'--home',home],{encoding:'utf8'});
  writeFileSync(join(folder,'a.md'),'**User**\n测试 FTS5\n---\n**Cursor**\n用 trigram');
  const command = ['import','cursor',folder,'--project','Notes'];
  assert.match(run(...command,'--dry-run'), /2 messages/);
  assert.ok(!existsSync(home));
  assert.match(run(...command),/2 messages/);
  assert.match(run(...command),/0 messages/);
  const { sessions } = JSON.parse(run('search','测试','--json'));
  assert.equal(JSON.parse(run('show',sessions[0].id,'--json')).messages.length,2);
  assert.match(JSON.parse(run('recall','--project','Notes')).hookSpecificOutput.additionalContext,/trigram/);
  assert.deepEqual(JSON.parse(run('recall','--project','Empty')),{});
});

test('CLI refuses misleading scope flags and a database inside the exchange', t => {
  const folder = mkdtempSync(join(tmpdir(),'hecue-bounds-'));
  t.after(() => rmSync(folder, {recursive:true, force:true}));
  const cli = fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
  const home = join(folder, 'nested');
  const run = (...args) => execFileSync(process.execPath, [cli,'--home',home,...args], {
    stdio: ['pipe','pipe','pipe'], encoding:'utf8', timeout:5000
  });
  assert.throws(() => run('serve','--project','Foo'),/does not apply/);
  assert.throws(() => run('sync',folder,'--source','cursor'),/does not apply/);
  assert.throws(() => run('sync',folder),/outside the sync/);
  assert.ok(!existsSync(home));
});

test('whole-chat search combines only eligible hits, then locates the latest in the full thread', t => {
  const db = memory(t);
  const stamp = '2026-05-10T12:00:00.000Z';
  const add = (row, position, device) => db.add([{ ...row, at: stamp }], { ...opts, device, position });
  add(prompt, 1, 'Laptop');
  add(answer, 2, 'Studio');
  add({ ...prompt, text: 'Later, unrelated message' }, 3, 'Laptop');
  const query = { q: '检索 example', match: 'thread' };
  assert.equal(db.sessions({ q: query.q }).total, 0);
  for (const filter of [{ device: 'Laptop' }, { device: 'Studio' }, { project: 'Elsewhere' }, { source: 'cursor' }]) {
    assert.equal(db.sessions({ ...query, ...filter }).total, 0);
  }
  const [hit] = db.sessions(query).sessions;
  assert.equal(hit.count, 3);
  assert.equal(hit.matchOffset, 1);
  assert.equal(hit.snippet, answer.text);
  assert.equal(hit.device, 'Studio');
  const thread = db.conversation(hit.id);
  assert.equal(thread.messages[hit.matchOffset].id, hit.matchId);
  assert.deepEqual(thread.messages.map(m => m.device), ['Laptop','Studio','Laptop']);
  assert.equal(db.sessions({ q: 'example' }).sessions[0].device, 'Studio');
  assert.equal(db.sessions({ device: 'Studio' }).sessions[0].snippet, answer.text);
  assert.equal(db.sessions({ ...query, id: 'f'.repeat(64) }).total, 0);
  assert.throws(() => db.sessions({ ...query, match: 'any' }), /mode/);
});

test('whole-chat search counts distinct terms, pages by latest hit and never joins different sessions', t => {
  const db = memory(t);
  const add = (row, session, n) => db.add([{ ...row, session, nativeId: String(n),
    at: new Date(1000 * n).toISOString() }], opts);
  add(prompt, 'a', 1);
  add(answer, 'a', 2);
  add(prompt, 'b', 3);
  add(answer, 'b', 4);
  add({ ...prompt, text: 'unrelated' }, 'a', 5);
  add(answer, 'c', 6);
  add(answer, 'c', 7);
  add(prompt, 'd', 8);
  const optsFor = { q: 'example example "hello" C++ %', match: 'thread', limit: 1 };
  const first = db.sessions(optsFor);
  assert.equal(first.total, 2);
  assert.equal(first.sessions[0].count, 2);
  const second = db.sessions({ ...optsFor, offset: 1 });
  assert.equal(second.sessions[0].count, 3);
  assert.equal(second.sessions[0].snippet, answer.text);
  assert.deepEqual(db.sessions({ ...optsFor, offset: 2 }), { total: 2, sessions: [] });
  assert.deepEqual(db.sessions({ ...optsFor, q: 'nonexistent *' }), { total: 0, sessions: [] });
  assert.equal(db.sessions({ ...optsFor, q: 'C++ "hello"' }).total, 3);
  assert.equal(db.sessions({ match: 'thread' }).total, 4);
});

test('snippets include hits deep in code and never cut an emoji in half', t => {
  const db = memory(t);
  const text = 'x'.repeat(64010) + '🚀' + 'a'.repeat(54) + 'LateNeedle' + '🚀'.repeat(150);
  db.add([prompt, { ...answer, text }], opts);
  for (const options of [{ q: 'lateneedle' }, { q: 'C++ LateNeedle', match: 'thread' }]) {
    const [hit] = db.sessions(options).sessions;
    assert.match(hit.snippet, /LateNeedle/);
    assert.ok(hit.snippet.length <= 241);
    assert.ok(hit.snippet.isWellFormed());
    assert.equal(hit.matchOffset, 1);
  }
});
