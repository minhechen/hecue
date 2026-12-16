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
  for (const s of ['api_key=', 'AI_CONTEXT_HUB_KEY=', 'Bearer ', 'sk-', 'github_pat_', 'access_token: ']) {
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
  const folder = mkdtempSync(join(tmpdir(),'hub-import-'));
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
  const folder = mkdtempSync(join(tmpdir(),'hub-bounds-'));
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
