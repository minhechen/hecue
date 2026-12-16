import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { eraseId } from '../src/erase-id.mjs';
import { createRelay, sync } from '../src/sync.mjs';

const secret = () => randomBytes(32).toString('base64url');
const key = secret(), token = secret(), purgeToken = secret();
const event = n => ({ id: n.toString(16).padStart(64, '0'), text: 'Demo ' + n });
const marker = messageId => ({ type: 'erase', id: eraseId(messageId), messageId });

async function fixture(t, mode = 'folder') {
  const dir = await mkdtemp(join(tmpdir(), 'hecue-privacy-'));
  let target = dir;
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  if (mode !== 'folder') {
    server = createRelay({ dir, token, purgeToken: mode === 'relay' ? purgeToken : undefined });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    target = 'http://127.0.0.1:' + server.address().port;
  }
  const root = join(dir, 'hecue-v1');
  const files = () => readdir(root);
  const run = (events, options = {}) => sync({
    target, key, token, purgeToken, events, known: new Set(), receive: () => true,
    erasedIds: () => events.filter(e => e.type === 'erase').map(e => e.messageId),
    ...options,
  });
  return { root, target, files, run };
}

for (const mode of ['folder', 'relay']) {
  test(mode + ' replaces encrypted originals, survives offline and stale copies, and confirms markers', async t => {
    const { run, root, files } = await fixture(t, mode);
    const original = event(1), erase = marker(original.id), keep = event(2);
    let confirmed;
    const onConfirmed = ids => { confirmed = ids; };
    await run([original], { onConfirmed });
    assert.deepEqual(confirmed, [original.id]);
    const oldFile = join(root, (await files())[0]);
    const box = await readFile(oldFile);
    await run([keep]);
    assert.deepEqual(await run([keep, erase], { onConfirmed }), { sent: 1, received: 0 });
    assert.deepEqual(new Set(confirmed), new Set([erase.id, keep.id]));
    assert.equal((await files()).length, 2);
    await assert.rejects(readFile(oldFile), { code: 'ENOENT' });

    // Offline writers may still have the erased ID in their upload snapshot.
    const received = [];
    assert.deepEqual(await run([original, keep], {
      onConfirmed,
      receive: e => { received.push(e); return true; },
      readEvent: () => assert.fail('must not upload an event erased during pull'),
    }), { sent: 0, received: 1 });
    assert.deepEqual(received, [erase]);
    assert.deepEqual(new Set(confirmed), new Set([erase.id, keep.id]));

    // A drive can restore the original before its marker in a future listing.
    await writeFile(oldFile, box);
    const fresh = [];
    assert.deepEqual(await run([], { receive: e => { fresh.push(e); return true; } }), { sent: 0, received: 2 });
    assert.deepEqual(new Set(fresh), new Set([erase, keep]));
    await assert.rejects(readFile(oldFile), { code: 'ENOENT' });
    assert.deepEqual(await run([keep, erase]), { sent: 0, received: 0 });
  });
}

test('deletions span more than one batch without republishing removed messages', async t => {
  const { run, files } = await fixture(t);
  const originals = Array.from({ length: 131 }, (_, i) => event(i));
  const markers = originals.map(e => marker(e.id));
  await run(originals);
  const previous = new Set(await files());
  assert.deepEqual(await run(markers), { sent: 131, received: 0 });
  const names = await files();
  assert.equal(names.length, 131);
  assert.ok(names.every(name => !previous.has(name)));
  assert.deepEqual(await run(originals), { sent: 0, received: 131 });
});

test('standalone event lists also prioritize an erasure over an obsolete local copy', async t => {
  const { run, files } = await fixture(t);
  const a = event(1), erased = marker(a.id);
  const result = await run([a, erased], { erasedIds: undefined });
  assert.deepEqual(result, { sent: 1, received: 0 });
  assert.equal((await files()).length, 1);
  const received = [];
  await run([], { receive: item => { received.push(item); return true; } });
  assert.deepEqual(received, [erased]);
});

test('invalid or damaged markers never authorize removal and failed passes never confirm', async t => {
  const { run, root, files } = await fixture(t);
  const original = event(1), erase = marker(original.id);
  await run([original]);
  const [name] = await files();
  const onConfirmed = () => assert.fail('failed sync was confirmed');
  await assert.rejects(run([{ ...erase, id: event(2).id }], { onConfirmed }), /Invalid deletion marker/);
  await assert.rejects(run([{ ...erase, text: 'private' }], { onConfirmed }), /Invalid deletion marker/);
  assert.deepEqual(await files(), [name]);

  // Restore an original beside a corrupted, already locally known marker.
  const backup = await readFile(join(root, name));
  await run([erase]);
  const path = join(root, (await files())[0]);
  const valid = await readFile(path, 'utf8');
  await writeFile(path, (valid[0] === 'A' ? 'B' : 'A') + valid.slice(1));
  await writeFile(join(root, name), backup);
  await assert.rejects(run([erase], { onConfirmed }), /Cannot authenticate/);
  assert.deepEqual(await readFile(join(root, name)), backup);
});

test('a concurrent local deletion is skipped without confirming or uploading null data', async t => {
  const { run, files } = await fixture(t);
  const a = event(1), b = event(2);
  let confirmed;
  const opts = { readEvent: id => id === b.id ? b : undefined, onConfirmed: ids => { confirmed = ids; } };
  assert.deepEqual(await run([a], opts), { sent: 0, received: 0 });
  assert.deepEqual(confirmed, []);
  assert.deepEqual(await files(), []);
  assert.deepEqual(await run([a, b], opts), { sent: 1, received: 0 });
  assert.deepEqual(confirmed, [b.id]);
  assert.equal((await files()).length, 1);
});

test('an old relay still replicates erasures and reports retained encrypted payloads', async t => {
  const { run, files } = await fixture(t, 'no-purge');
  const original = event(1), erase = marker(original.id);
  await run([original]);
  assert.deepEqual(await run([erase]), { sent: 1, received: 0, purgePending: 1 });
  const received = [];
  assert.deepEqual(await run([], { receive: e => { received.push(e); return true; } }),
    { sent: 0, received: 1, purgePending: 1 });
  assert.deepEqual(received, [erase]);
  assert.equal((await files()).length, 2);
});

test('relay requires a separate purge proof and a matching on-disk marker', async t => {
  const { target, run, files, root } = await fixture(t, 'relay');
  const original = event(1), erase = marker(original.id);
  await run([original]);
  const [name] = await files();
  assert.deepEqual(await run([erase], { purgeToken: undefined }), { sent: 1, received: 0, purgePending: 1 });
  await assert.rejects(run([erase], { purgeToken: secret() }), /403/);
  for (const invalid of [key, token, 'bad']) {
    await assert.rejects(run([erase], { purgeToken: invalid }), /HECUE_PURGE_TOKEN/);
  }
  assert.throws(() => createRelay({ dir: root, token, purgeToken: token }), /HECUE_PURGE_TOKEN/);
  const markerName = (await files()).find(file => file !== name);
  const purge = (pairs, signed, bearer = token) => {
    const body = JSON.stringify(pairs);
    const headers = { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' };
    if (signed) headers['X-Hecue-Purge-Proof'] = createHmac('sha256', purgeToken)
      .update('hecue-v1/purge/').update(body).digest('hex');
    return fetch(target + '/v1/purge', { method: 'POST', headers, body }).then(async response => {
      await response.body.cancel();
      return response.status;
    });
  };
  const digest = createHash('sha256').update(await readFile(join(root, markerName))).digest('hex');
  const pair = [name.slice(0,64), markerName.slice(0,64), digest];
  assert.equal(await purge([pair], true, secret()), 401);
  assert.equal(await purge([pair], false), 403);
  assert.equal(await purge([[pair[0], pair[1], 'f'.repeat(64)]], true), 400);
  assert.equal(await purge([[pair[0], pair[0], digest]], true), 400);
  assert.equal((await files()).length, 2);
  assert.deepEqual(await run([erase]), { sent: 0, received: 0 });
  assert.deepEqual(await files(), [markerName]);
});
