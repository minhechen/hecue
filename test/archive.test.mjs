import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openStore } from '../src/store.mjs';
import { syncStore } from '../src/sync-store.mjs';
import { eraseId } from '../src/erase-id.mjs';

const options = { source:'codex', project:'Search' };
const row = (session, text, at, role='user') => ({ session, role, nativeId: text, text, at });
const old = '2020-02-01T12:00:00.000Z';
const recent = new Date().toISOString();
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'hecue-archive-'));
  const stores = new Set();
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const open = name => {
    const db = openStore(join(root, name, 'history.sqlite'));
    db.set('device', name);
    stores.add(db);
    return db;
  };
  const close = db => { db.close(); stores.delete(db); };
  const settings = { target: join(root,'exchange'), key: randomBytes(32).toString('base64url') };
  const run = (db, extra) => syncStore(db, { ...settings, ...extra });
  return { root, open, close, run, settings };
}

test('three offline stores converge after a non-origin device forgets a conversation', async t => {
  const { open, close, run, settings } = fixture(t);
  const a = open('Laptop'), b = open('Desktop'), c = open('Studio');
  const rows = [row('one','privatephrase',old), row('one','不要保留',old,'assistant')];
  a.add(rows, options);
  a.add([row('two','keep this chat',recent)], options);
  const id = a.sessions({ q:'privatephrase' }).sessions[0].id;
  assert.equal(a.status().sync.pending,3);
  assert.equal(a.conversation(id).messages[0].syncState,'pending');
  const pass = run(a);
  assert.equal(a.status().sync.state,'syncing');
  assert.deepEqual(await pass, { sent: 3, received: 0 });
  assert.equal(a.conversation(id).messages[0].syncState,'uploaded');
  await run(b);
  await run(c);
  assert.equal(b.conversation(id).messages[0].syncState,'received');
  assert.equal(b.status().sync.devices[0].device,'Laptop');
  close(c);
  const { fingerprint } = b.previewDeletion({ id });
  assert.deepEqual(b.deleteSelection({ id },fingerprint), { messages: 2, sessions: 1 });
  assert.equal(b.status().sync.deletedPending,2);
  assert.equal(b.sessions({q:'不要保留'}).total,0);
  assert.equal(b.conversation(id),null);
  assert.equal(b.outbound().length,2);
  assert.doesNotMatch(JSON.stringify(b.outbound()), /privatephrase|不要保留|Laptop|codex/);
  assert.deepEqual(await run(b), { sent: 2, received: 0 });
  assert.equal(b.status().sync.deletedPending,0);
  assert.equal(readdirSync(join(settings.target,'hecue-v1')).length,3);
  assert.deepEqual(await run(a),{ sent:0, received:2 });
  assert.equal(a.add(rows,options),0);
  const resumed = open('Studio');
  assert.equal(resumed.sessions({q:'privatephrase'}).total,1);
  await run(resumed);
  const fresh = open('New');
  await run(fresh);
  for (const db of [a,b,resumed,fresh]) {
    assert.equal(db.sessions({q:'privatephrase'}).total,0);
    assert.equal(db.sessions({q:'keep'}).total,1);
    assert.equal(db.status().messages,1);
    assert.equal(db.status().sync.pending,0);
    assert.equal(db.status().sync.deletedPending,0);
    assert.deepEqual(await run(db), { sent:0, received:0 });
  }
  assert.equal(a.add([row('one','brand new prompt',recent)], options),1);
  assert.equal(a.conversation(id).messages.length,1);
});

test('deletion checks exact preview, preserves active threads and is off by default', t => {
  const { open, close } = fixture(t);
  const db = open('Watch');
  db.add([row('one','old prompt',old),row('two','another prompt',old)], options);
  assert.equal(db.status().retentionDays, null);
  assert.equal(db.applyRetention().messages,0);
  const { fingerprint } = db.previewDeletion({ days:30 });
  db.add([row('two','current answer',recent,'assistant')], options);
  assert.throws(() => db.deleteSelection({days:30},fingerprint,true),/changed/);
  assert.equal(db.status().retentionDays,null);
  assert.equal(db.status().messages,3);
  for (const invalid of [{}, {id:'bad'}, {days:'0'}, {days:0}, {days:2.5}, {days:36501}, {id:'a'.repeat(64),days:30}]) {
    assert.throws(() => db.previewDeletion(invalid));
  }
  const fresh = db.previewDeletion({days:30});
  assert.equal(fresh.sessions,1);
  assert.deepEqual(db.deleteSelection({days:30},fresh.fingerprint,true), {messages:1,sessions:1});
  assert.equal(db.status().messages,2);
  close(db);
  const reopened = open('Watch');
  assert.equal(reopened.retentionDays(),30);
  assert.equal(reopened.applyRetention().messages,0);
  assert.equal(reopened.applyRetention(Date.now()+31*86400000).messages,2);
  reopened.disableRetention();
  assert.equal(reopened.retentionDays(),null);
});

test('opt-in expiry is applied to newly received inactive threads and published in one sync invocation', async t => {
  const { open, run } = fixture(t);
  const a = open('A'), b = open('B');
  a.add([row('old','expiredprompt',old)],options);
  await run(a);
  b.deleteSelection({days:30},b.previewDeletion({days:30}).fingerprint,true);
  await run(b);
  assert.equal(b.status().messages,0);
  assert.equal(b.status().sync.deletedPending,0);
  await run(a);
  assert.equal(a.status().messages,0);
  assert.equal(a.retentionDays(),null);
});

test('malformed markers are rejected and a pending erasure survives a failed sync', async t => {
  const { open, run, settings } = fixture(t);
  const a = open('A');
  a.add([row('one','secretphrase',old)],options);
  const [{id:messageId,sessionId:id}] = a.outbound();
  const marker = {type:'erase',messageId,id:eraseId(messageId)};
  for (const value of [{...marker,id:'0'.repeat(64)},{...marker,messageId:'broken'},{...marker,text:'leak'}]) {
    assert.throws(() => a.insert(value));
  }
  assert.equal(a.status().messages,1);
  await run(a);
  const last = a.status().sync.lastSuccess;
  a.deleteSelection({id},a.previewDeletion({id}).fingerprint);
  await assert.rejects(run(a,{key:'invalid'}), /HECUE_KEY/);
  const status = a.status().sync;
  assert.equal(status.lastSuccess,last);
  assert.equal(status.state,'error');
  assert.equal(status.error,'key');
  assert.equal(status.deletedPending,1);
  assert.ok(!JSON.stringify(status).includes(settings.key));
  assert.ok(!JSON.stringify(status).includes(settings.target));
  await run(a);
  assert.equal(a.status().sync.error,null);
  assert.equal(a.status().sync.deletedPending,0);
});

test('CLI preview, scoped confirmation and reimport preserve source files and prevent resurrection', t => {
  const { root } = fixture(t);
  const file = join(root,'chat.md');
  const text = '**User**\nhello archive\n---\n**Cursor**\nhello again';
  writeFileSync(file,text);
  const cli = fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
  const run = (...args) => execFileSync(process.execPath,[cli,...args,'--home',join(root,'A')],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  const load = () => run('import','cursor',file,'--project','Atlas');
  load();
  const [{id}] = JSON.parse(run('search','hello','--json')).sessions;
  const plan = JSON.parse(run('forget',id));
  assert.equal(plan.messages,2);
  assert.equal(JSON.parse(run('status')).messages,2);
  assert.throws(() => run('forget',id,'--confirm','0'.repeat(64)), /changed/);
  assert.throws(() => run('prune','--days','0'));
  assert.equal(JSON.parse(run('prune','--days','30')).messages,0);
  assert.equal(JSON.parse(run('forget',id,'--confirm',plan.fingerprint)).messages,2);
  assert.equal(readFileSync(file,'utf8'),text);
  assert.match(load(),/0 messages/);
  assert.equal(JSON.parse(run('status')).messages,0);
});
