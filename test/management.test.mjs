import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDashboard } from '../src/server.mjs';
import { openStore } from '../src/store.mjs';

const token = 'isolated-setup-fixture'.padEnd(43, 'x');
const auth = { 'X-Hecue-Token': token };
const project = 'SetupFixture';
const options = { project, source: 'codex', device: 'FixtureLaptop' };
const row = (session, text, at) => ({ session, text, at, role: 'user', nativeId: text });

async function dashboard(t, readOnly = false) {
  const home = mkdtempSync(join(tmpdir(), 'hecue-dashboard-'));
  const store = openStore();
  const server = createDashboard(store, { home, token: readOnly ? undefined : token, pairing:{address:'127.0.0.1'} });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const headers = { ...auth, Origin: url, 'Content-Type': 'application/json' };
  async function request(path, status, init) {
    const response = await fetch(url + '/api/' + path, init);
    const data = await response.json();
    assert.equal(response.status, status, init.method + ' ' + path);
    return data;
  }
  const get = (path, status = 200, h = auth) => request(path, status, { method: 'GET', headers: h });
  const post = (path, data, status = 200, h = headers) => request(path, status, {
    method: 'POST', headers: h, body: JSON.stringify(data),
  });
  return { home, store, url, headers, get, post };
}

test('read-only dashboards cannot be upgraded by sending setup headers', async t => {
  const { store, get, post } = await dashboard(t, true);
  store.add([row('one', 'keep me')], options);
  assert.equal((await get('status')).management, false);
  await get('setup', 404);
  await get('pair',404);
  for (const route of ['setup/preview', 'setup/import', 'privacy/preview', 'privacy/delete', 'privacy/retention',
    'pair/host','pair/join','pair/confirm','capture/enable','capture/disable']) {
    await post(route, {}, 405);
  }
  assert.equal(store.status().messages, 1);
});

test('two fresh dashboards pair and display a new prompt before the reply, leaving old transcripts private', async t => {
  const a = await dashboard(t);
  const b = await dashboard(t);
  const dir = join(a.home,'.codex','sessions');
  mkdirSync(dir,{ recursive:true });
  const file = join(dir,'one.jsonl');
  const prompt = message => JSON.stringify({ type:'event_msg',payload:{ type:'user_message', message } }) + '\n';
  writeFileSync(file,prompt('Private older text'));
  await a.get('pair',403,{});
  await a.post('pair/host',{},403,{ ...a.headers,Origin:'https://example.org' });
  assert.equal((await a.get('pair')).state,'idle');
  const start = performance.now();
  const enabled = await a.post('capture/enable',{source:'codex',project:'Trip'});
  assert.equal(enabled.rules[0].captured,0);
  const { code, qr } = await a.post('pair/host',{});
  assert.match(qr,/^data:image\/svg\+xml/);
  assert.equal((await a.get('pair')).code,code);
  await b.post('pair/join',{ code });
  for (let n=0; n<120 && (await b.get('pair')).state !== 'verify'; n++) await sleep(25);
  const { verification } = await b.get('pair');
  assert.match(verification,/^\d{6}$/);
  assert.equal((await a.get('pair')).verification,verification);
  await a.post('pair/confirm',{ verification });
  await b.post('pair/confirm',{ verification });
  appendFileSync(file,prompt('Can we export a map offline?'));
  let hits;
  for (let n=0; n<100; n++) {
    hits = await b.get('sessions?q=offline');
    if (hits.total) break;
    await sleep(100);
  }
  assert.equal(hits.total,1);
  t.diagnostic('Enable capture, pair, append and search on second device took ' + Math.round(performance.now()-start) + ' ms');
  assert.equal(hits.sessions[0].project,'Trip');
  assert.equal((await b.get('sessions?q=older')).total,0);
  assert.equal((await b.get('status')).messages,1);
  assert.equal((await b.get('status')).capture.rules.length,0);
  assert.equal((await a.get('status')).capture.rules[0].captured,1);
  assert.equal((await a.post('capture/disable',{ source:'codex' })).rules.length,0);
  for (const client of [a,b]) {
    assert.doesNotMatch(JSON.stringify(await client.get('status')),/PRIVATE KEY|CERTIFICATE|\.jsonl/);
    assert.equal((await client.post('pair/forget',{})).state,'idle');
  }
});

test('setup requires a capability for private reads and exact Origin plus JSON for writes', async t => {
  const { store, url, headers, get, post } = await dashboard(t);
  store.add([row('one', 'private canary')], options);
  const { id } = (await get('sessions')).sessions[0];
  for (const h of [{}, { 'X-Hecue-Token': 'b'.repeat(43) }]) {
    const status = await get('status', 200, h);
    assert.equal(status.management, false);
    assert.equal(status.needsToken, true);
    assert.equal(status.messages, 0);
    assert.ok(!JSON.stringify(status).includes(token));
    assert.doesNotMatch(JSON.stringify(status), /SetupFixture|FixtureLaptop|private canary/);
    assert.deepEqual(await get('sessions', 200, h), { total: 0, sessions: [] });
    await get('sessions/' + id, 403, h);
    await get('setup', 403, h);
    await post('privacy/preview', { id }, 403, { ...h, Origin: url, 'Content-Type': 'application/json' });
  }
  await post('privacy/preview', { id }, 403, { ...auth, 'Content-Type': 'application/json' });
  await post('privacy/preview', { id }, 403, { ...headers, Origin: 'https://example.org' });
  await post('privacy/preview', { id }, 415, { ...headers, 'Content-Type': 'text/plain' });
  await post('privacy/preview', { id: 'x'.repeat(4097) }, 413);
  assert.equal(store.status().messages, 1);
});

test('setup imports one previewed file and the demo remains isolated from that archive', async t => {
  const { home, url, get, post } = await dashboard(t);
  const folder = join(home, '.codex', 'sessions', '2026', '11', '15');
  mkdirSync(folder, { recursive: true });
  const records = [
    { type: 'session_meta', payload: { id: 'demo-native-id' } },
    { type: 'event_msg', payload: { type: 'user_message', message: 'citrine canary' } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'quartz canary' } },
  ];
  const file = join(folder, 'rollout-example.jsonl');
  writeFileSync(file, records.map(r => JSON.stringify(r)).join('\n'));
  const { sources } = await get('setup');
  assert.ok(!JSON.stringify(sources).includes('canary'));
  const [{ id }] = sources.find(s => s.source === 'codex').files;
  const rejected = await post('setup/preview', { id: file, project }, 400);
  assert.ok(!JSON.stringify(rejected).includes('rollout-example'));
  const preview = await post('setup/preview', { id, project });
  assert.equal(preview.messages, 2);
  assert.match(preview.sample, /citrine canary/);
  const before = await get('status');
  assert.equal(before.management, true);
  assert.ok(!JSON.stringify(before).includes(token));
  assert.equal(before.messages, 0);
  const { imported, sessionId } = await post('setup/import', { id, project, previewId: preview.previewId });
  assert.equal(imported, 2);
  await post('setup/import', { id, project, previewId: preview.previewId }, 409);
  const changed = await post('setup/preview', { id, project });
  writeFileSync(file, '{}');
  await post('setup/import', { id, project, previewId: changed.previewId }, 409);
  const found = await get('sessions?q=citrine+quartz&match=thread');
  assert.equal(found.total, 1);
  assert.equal(found.sessions[0].id, sessionId);
  assert.equal(found.sessions[0].project, project);
  assert.equal((await get('sessions/' + sessionId)).messages.length, 2);
  const response = await fetch(url + '/demo');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('hecue-samples'));
  for (const value of [token, project, sessionId, 'citrine canary', 'quartz canary', 'rollout-example']) {
    assert.ok(!html.includes(value));
  }
});

test('deletion rejects stale and replayed plans and preserves every other conversation', async t => {
  const { store, get, post } = await dashboard(t);
  store.add([row('one', 'remove'), row('two', 'keep')], options);
  const { id } = (await get('sessions?q=remove')).sessions[0];
  await post('privacy/delete', { id }, 409);
  const old = await post('privacy/preview', { id });
  assert.equal(old.messages, 1);
  store.add([row('one', 'new since preview')], options);
  await post('privacy/delete', { previewId: old.previewId }, 409);
  assert.equal((await get('status')).messages, 3);
  const { previewId, messages } = await post('privacy/preview', { id });
  assert.equal(messages, 2);
  assert.equal((await post('privacy/delete', { previewId })).messages, 2);
  await post('privacy/delete', { previewId }, 409);
  await get('sessions/' + id, 404);
  assert.equal((await get('sessions?q=keep')).total, 1);
  assert.equal((await get('status')).sync.deletedPending, 2);
});

test('retention requires a matching preview and removes only whole inactive chats', async t => {
  const { store, get, post } = await dashboard(t);
  const old = '2000-01-01T00:00:00Z';
  store.add([row('idle', 'inactive', old), row('mixed', 'historic', old), row('mixed', 'recent')], options);
  const plan = await post('privacy/preview', { days: 30 });
  assert.equal(plan.sessions, 1);
  assert.equal(plan.messages, 1);
  await post('privacy/retention', { days: 31, previewId: plan.previewId }, 400);
  assert.equal((await get('status')).retentionDays, null);
  assert.equal((await get('status')).messages, 3);
  const { previewId } = await post('privacy/preview', { days: 30 });
  const result = await post('privacy/retention', { days: 30, previewId });
  assert.equal(result.messages, 1);
  assert.equal((await get('status')).retentionDays, 30);
  assert.equal((await get('sessions?q=historic')).sessions[0].count, 2);
  await post('privacy/retention', { days: 30, previewId }, 409);
  await post('privacy/retention', { days: null });
  assert.equal((await get('status')).retentionDays, null);
});
