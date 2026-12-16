import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelay, sync } from '../src/sync.mjs';

const secret = () => randomBytes(32).toString('base64url');
const key = secret();
const token = secret();
const event = n => ({ id: n.toString(16).padStart(64, '0'), text: '同步测试 ' + n });

async function folder(t) {
  const target = await mkdtemp(join(tmpdir(), 'hub-sync-'));
  t.after(() => rm(target, { recursive: true, force: true }));
  return target;
}

async function relay(t) {
  const server = createRelay({ token, dir: await folder(t) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

function device(target, events = []) {
  const data = new Map(events.map(e => [e.id, e]));
  const run = overrides => sync({
    target, key, token, events, known: new Set(data.keys()),
    receive(e) {
      if (data.has(e.id)) return false;
      data.set(e.id, e);
      return true;
    },
    ...overrides,
  });
  return { run, data };
}

for (const connect of [folder, relay]) {
  test(connect.name + ' supports offline exchange, two directions, retries and batches', async t => {
    const target = await connect(t);
    const a = device(target, Array.from({ length: 130 }, (_, i) => event(i)));
    const b = device(target, [event(200)]);
    assert.deepEqual(await a.run(), { sent: 130, received: 0 });
    assert.deepEqual(await b.run(), { sent: 1, received: 130 });
    assert.deepEqual(await a.run(), { sent: 0, received: 1 });
    assert.deepEqual(await b.run(), { sent: 0, received: 0 });
    assert.deepEqual(a.data, b.data);
    assert.deepEqual(a.data.get(event(200).id), event(200));
  });
}

test('drive names and payloads are opaque, wrong keys fail before upload', async t => {
  const target = await folder(t);
  const root = join(target, 'ai-context-hub-v1');
  await device(target, [event(1)]).run();
  const b = device(target, [event(2)]);
  await assert.rejects(b.run({ key: secret() }), /authenticate/);
  const files = await readdir(root);
  assert.equal(files.length, 1);
  assert.ok(!files[0].includes(event(1).id));
  const path = join(root, files[0]);
  const box = await readFile(path, 'utf8');
  assert.ok(!box.includes(event(1).text));
  await writeFile(path, (box[0] === 'a' ? 'b' : 'a') + box.slice(1));
  await assert.rejects(b.run(), /authenticate/);
  assert.equal(b.data.size, 1);
});

test('ciphertext is bound to the object name', async t => {
  const target = await folder(t);
  const root = join(target, 'ai-context-hub-v1');
  await device(target, [event(1), event(2)]).run();
  const [x, y] = await readdir(root);
  await writeFile(join(root, x), await readFile(join(root, y)));
  await assert.rejects(device(target).run(), /authenticate/);
});

test('concurrent pushes are idempotent', async t => {
  const target = await folder(t);
  const a = device(target, [event(1)]);
  await Promise.all([a.run(), a.run(), a.run()]);
  assert.deepEqual(await device(target).run(), { sent: 0, received: 1 });
});

test('invalid keys, tokens and relay URLs are rejected before network access', async () => {
  const a = device('http://127.0.0.1:1');
  await assert.rejects(a.run({ key: 'password' }), /AI_CONTEXT_HUB_KEY/);
  await assert.rejects(a.run({ token: key }), /must differ/);
  await assert.rejects(a.run({ token: '' }), /AI_CONTEXT_HUB_TOKEN/);
  await assert.rejects(a.run({ target: 'http://relay.invalid' }), /HTTPS/);
  await assert.rejects(a.run({ target: 'https://user@example.org' }), /credentials/);
  await assert.rejects(a.run({ target: 'https://example.org?token=1' }), /credentials/);
  assert.throws(() => createRelay({ dir: '.', token: '' }), /AI_CONTEXT_HUB_TOKEN/);
});

test('relay rejects wrong bearer tokens and invalid object names', async t => {
  const target = await relay(t);
  await assert.rejects(device(target).run({ token: secret() }), /401/);
  const response = await fetch(target + '/v1/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(['../other']),
  });
  assert.equal(response.status, 400);
});

test('drive exchange rejects symlinks', { skip: process.platform === 'win32' }, async t => {
  const target = await folder(t);
  await device(target).run();
  const path = join(target, 'ai-context-hub-v1', event(1).id + '.ach');
  await symlink(join(target, 'unrelated'), path);
  await assert.rejects(device(target).run(), /Invalid sync object path/);
});

test('large batches split by byte size', async t => {
  const target = await relay(t);
  const events = [1, 2].map(n => ({ ...event(n), text: 'x'.repeat(3 * 1024 * 1024) }));
  assert.equal((await device(target, events).run()).sent, 2);
  const b = device(target);
  assert.equal((await b.run()).received, 2);
  assert.equal(b.data.get(events[0].id).text.length, 3 * 1024 * 1024);
});
