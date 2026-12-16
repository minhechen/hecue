// The relay and sync drive see only opaque object names and AEAD envelopes.
import {
  createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync,
  randomBytes, timingSafeEqual,
} from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { eraseId } from './erase-id.mjs';

const ID = /^[0-9a-f]{64}$/;
const FORMAT = 'hecue-v1';
const MAX_EVENT = 4 * 1024 * 1024;
const MAX_BOX = 4 * Math.ceil((MAX_EVENT + 28) / 3);
const MAX_WIRE = 8 * 1024 * 1024;
const MAX_BATCH = 128;
const MAX_OBJECTS = 100_000;
// An interrupted replacement may leave one batch of originals alongside
// their markers. Allow a retry to finish the cleanup even at capacity.
const MAX_INDEX = MAX_OBJECTS + MAX_BATCH;

function check(value, message = 'Invalid sync data') {
  if (!value) throw new Error(message);
}

function validId(id) {
  return typeof id === 'string' && ID.test(id);
}

function validBatch(list) {
  return Array.isArray(list) && list.length > 0 && list.length <= MAX_BATCH;
}

function validBox(box) {
  return typeof box === 'string' && box.length >= 40 && box.length <= MAX_BOX
    && /^[A-Za-z0-9_-]+$/.test(box);
}

function validateToken(token) {
  check(typeof token === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(token),
    'Set HECUE_TOKEN to a separate 16–256 character URL-safe token.');
}

function validatePurgeToken(purgeToken, token, key) {
  if (purgeToken === undefined) return;
  check(typeof purgeToken === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(purgeToken)
    && purgeToken !== token && purgeToken !== key,
  'Use a distinct 16–256 character URL-safe HECUE_PURGE_TOKEN.');
}

function validateMarker(event) {
  check(event?.type === 'erase' && validId(event.messageId) && event.id === eraseId(event.messageId)
    && Object.keys(event).length === 3, 'Invalid deletion marker');
}

// The relay cannot decrypt a marker. A second, optional credential lets a
// client that verified it authorize only this exact batch of replacements.
const boxDigest = box => createHash('sha256').update(box).digest('hex');
const purgeProof = (token, pairs) => createHmac('sha256', token)
  .update(FORMAT + '/purge/').update(JSON.stringify(pairs)).digest();

function vault(key) {
  check(typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key)
    && Buffer.from(key, 'base64url').toString('base64url') === key,
  'Set HECUE_KEY to a 32-byte base64url key from hecue keygen.');
  const derive = label => hkdfSync('sha256', Buffer.from(key, 'base64url'), FORMAT, label, 32);
  const cipherKey = derive('cipher');
  const nameKey = derive('name');

  function name(id) {
    check(validId(id), 'Invalid event ID');
    return createHmac('sha256', nameKey).update(id).digest('hex');
  }

  function seal(id, event) {
    const json = Buffer.from(JSON.stringify(event));
    check(json.length <= MAX_EVENT, 'Sync event exceeds 4 MiB');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', cipherKey, iv);
    cipher.setAAD(Buffer.from(FORMAT + '/' + id));
    const body = Buffer.concat([cipher.update(json), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
  }

  function unseal(id, box) {
    try {
      check(validBox(box));
      const bytes = Buffer.from(box, 'base64url');
      check(bytes.toString('base64url') === box && bytes.length <= MAX_EVENT + 28);
      const decipher = createDecipheriv('aes-256-gcm', cipherKey, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(FORMAT + '/' + id));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const json = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
      const event = JSON.parse(json.toString());
      check(name(event.id) === id);
      return event;
    } catch {
      throw new Error('Cannot authenticate sync object. Check HECUE_KEY and the integrity of the exchange.');
    }
  }
  return { name, seal, unseal };
}

// Publish complete objects only. Hard links give concurrent writers an atomic
// "create if absent". Some virtual drives only support same-directory rename.
async function publish(path, box) {
  const temporary = path + '.' + randomBytes(16).toString('hex') + '.tmp';
  try {
    await writeFile(temporary, box, { flag: 'wx', mode: 0o600 });
    try {
      await link(temporary, path);
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(error.code)) throw error;
      try {
        await lstat(path);
        return false;
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      await rename(temporary, path);
    }
    return true;
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function readBox(path, markerDigest) {
  const info = await lstat(path);
  check(info.isFile() && info.size <= MAX_BOX, 'Invalid sync object file');
  const access = markerDigest ? constants.O_RDWR : constants.O_RDONLY;
  const file = await open(path, access | (constants.O_NOFOLLOW ?? 0));
  try {
    const box = await file.readFile('utf8');
    check(validBox(box), 'Invalid sync object encoding');
    if (markerDigest) {
      check(boxDigest(box) === markerDigest, 'Deletion marker changed during sync');
      await file.sync(); // Flush the verified replacement before unlinking any data.
    }
    return box;
  } finally {
    await file.close();
  }
}

function directory(dir) {
  check(typeof dir === 'string' && dir.trim(), 'Provide a private sync directory');
  const root = resolve(dir, FORMAT);
  async function ready() {
    await mkdir(root, { recursive: true, mode: 0o700 });
    check((await lstat(root)).isDirectory(), 'Invalid sync directory');
  }
  async function list() {
    await ready();
    const items = await readdir(root, { withFileTypes: true });
    const ids = [];
    for (const item of items) {
      if (!/^[a-f0-9]{64}\.hecue$/.test(item.name)) continue;
      check(item.isFile(), 'Invalid sync object path');
      ids.push(item.name.slice(0, 64));
    }
    check(ids.length <= MAX_INDEX, 'Exchange exceeds 100,000 objects');
    return ids;
  }
  async function read(ids) {
    check(validBatch(ids) && ids.every(validId));
    await ready();
    let size = 0;
    const result = [];
    for (const id of ids) {
      const box = await readBox(join(root, id + '.hecue'));
      size += box.length + 80;
      if (size > MAX_WIRE) break;
      result.push([id, box]);
    }
    return result;
  }
  async function write(batch) {
    check(validBatch(batch) && batch.every(pair => Array.isArray(pair)
      && pair.length === 2 && validId(pair[0]) && validBox(pair[1])));
    await ready();
    let count = 0;
    for (const [id, box] of batch) {
      if (await publish(join(root, id + '.hecue'), box)) count++;
    }
    return count;
  }
  async function purge(pairs) {
    check(validBatch(pairs) && pairs.every(pair => Array.isArray(pair)
      && pair.length === 3 && pair.every(validId) && pair[0] !== pair[1]));
    await ready();
    for (const [name, marker, digest] of pairs) {
      // Bind removal to the very same marker the client authenticated.
      await readBox(join(root, marker + '.hecue'), digest);
      const path = join(root, name + '.hecue');
      try {
        check((await lstat(path)).isFile(), 'Invalid sync object path');
        await unlink(path);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    return pairs.length;
  }
  return { list, read, write, purge, canPurge: true };
}

async function readJSON(stream) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    size += chunk.length;
    check(size <= MAX_WIRE, 'Sync request or response too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function remote(target, token, purgeToken) {
  const url = new URL(target);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  check(url.protocol === 'https:' || (url.protocol === 'http:' && local),
    'Relay requires HTTPS except on loopback');
  check(!url.username && !url.password && !url.search && !url.hash,
    'Relay URL must not include credentials, query parameters or a fragment');
  validateToken(token);

  let canPurge = false;
  async function call(route, payload) {
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    if (route === 'purge') headers['X-Hecue-Purge-Proof'] = purgeProof(purgeToken, payload).toString('hex');
    const response = await fetch(url.href.replace(/\/+$/, '') + '/v1/' + route, {
      method: payload ? 'POST' : 'GET',
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Sync relay returned HTTP ' + response.status);
    }
    if (route === 'list') canPurge = Boolean(purgeToken) && response.headers.get('x-hecue-purge') === 'v1';
    return readJSON(response.body);
  }
  return {
    list: () => call('list'), read: ids => call('read', ids), write: batch => call('write', batch),
    get canPurge() { return canPurge; }, purge: pairs => call('purge', pairs),
  };
}

// Read the encrypted marker back before touching any payload. A stale list,
// a damaged object, or an unsuccessful upload must never authorize removal.
async function prune(exchange, crypto, present, replacements, markers) {
  if (!exchange.canPurge) return;
  for (let i = 0; i < markers.length; i += MAX_BATCH) {
    const batch = markers.slice(i, i + MAX_BATCH);
    const rows = await exchange.read(batch);
    check(Array.isArray(rows) && rows.length === batch.length, 'Missing deletion marker');
    const pairs = rows.map((row, n) => {
      check(Array.isArray(row) && row.length === 2 && row[0] === batch[n]);
      const [name, box] = row;
      const event = crypto.unseal(name, box);
      validateMarker(event);
      const original = crypto.name(event.messageId);
      check(original === replacements.get(name), 'Mismatched deletion marker');
      return [original, name, boxDigest(box)];
    });
    check(await exchange.purge(pairs) === pairs.length, 'Incomplete sync cleanup');
    for (const [original, name] of pairs) {
      present.delete(original);
      replacements.delete(name);
    }
  }
}

export async function sync({ target, key, token, purgeToken, events, known, receive, readEvent, erasedIds, onConfirmed }) {
  check(typeof target === 'string' && target.trim(), 'Specify a directory or relay URL');
  const crypto = vault(key);
  const viaURL = /^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target);
  if (viaURL) check(token !== key, 'HECUE_TOKEN must differ from HECUE_KEY');
  if (viaURL) validatePurgeToken(purgeToken, token, key);
  const exchange = viaURL ? remote(target, token, purgeToken) : directory(target);
  const local = new Map(events.map(event => [crypto.name(event.id), event]));
  const seen = new Set(local.keys());
  for (const id of known) seen.add(crypto.name(id));
  const erased = new Set(erasedIds?.());
  for (const event of events) {
    if (event.type !== 'erase') continue;
    validateMarker(event);
    erased.add(event.messageId);
  }
  for (const id of erased) seen.add(crypto.name(id));

  const ids = await exchange.list();
  check(Array.isArray(ids) && ids.length <= MAX_INDEX && ids.every(validId), 'Invalid sync index');
  const present = new Set(ids);
  const missing = [...present].filter(id => !seen.has(id));
  const confirmed = new Set();
  let sent = 0;
  let received = 0;

  // Pull first. Detect wrong keys before publishing into an existing exchange.
  for (let i = 0; i < missing.length;) {
    const request = missing.slice(i, i + MAX_BATCH);
    const rows = await exchange.read(request);
    check(validBatch(rows) && rows.length <= request.length);
    for (const row of rows) {
      check(Array.isArray(row) && row.length === 2 && row[0] === missing[i]);
      i++;
      const event = crypto.unseal(row[0], row[1]);
      if (event.type === 'erase') {
        validateMarker(event);
        erased.add(event.messageId);
        confirmed.add(event.id);
      } else if (erased.has(event.id) || present.has(crypto.name(eraseId(event.id)))) {
        // The marker may sort after the original, even in a later batch.
        // Do not briefly revive the original while waiting for the marker.
        continue;
      }
      if (await receive(event)) received++;
    }
  }

  // Pulling a marker can invalidate an event in the original local snapshot.
  for (const id of erasedIds?.() ?? []) erased.add(id);
  const replacements = new Map();
  for (const id of erased) {
    const original = crypto.name(id);
    if (present.has(original)) replacements.set(crypto.name(eraseId(id)), original);
  }
  await prune(exchange, crypto, present, replacements, [...replacements.keys()].filter(id => present.has(id)));
  const markers = [], messages = [];
  for (const [name, event] of local) {
    if (erased.has(event.id)) continue;
    if (present.has(name)) confirmed.add(event.id);
    else if (replacements.has(name)) markers.push(name);
    else messages.push(name);
  }
  const outgoing = markers.concat(messages);
  const freed = exchange.canPurge ? markers.length : 0;
  check(present.size + outgoing.length - freed <= MAX_OBJECTS, 'Exchange exceeds 100,000 objects');
  for (let i = 0; i < outgoing.length;) {
    let size = 0;
    const batch = [];
    while (i < outgoing.length && batch.length < MAX_BATCH) {
      const id = outgoing[i];
      const entry = local.get(id);
      const event = readEvent ? readEvent(entry.id) : entry;
      if (!event) { i++; continue; } // Concurrent local deletion.
      check(event.id === entry.id);
      if (event.type === 'erase' || replacements.has(id)) validateMarker(event);
      const box = crypto.seal(id, event);
      size += box.length + 80;
      if (size > MAX_WIRE) break;
      batch.push([id, box]);
      i++;
    }
    if (!batch.length) continue;
    check(present.size + batch.length <= MAX_INDEX, 'Exchange exceeds 100,000 objects');
    const count = await exchange.write(batch);
    check(Number.isInteger(count) && count >= 0 && count <= batch.length);
    if (count < batch.length) {
      // Another writer may have published first. Confirm those names too.
      const listed = await exchange.list();
      check(Array.isArray(listed) && listed.length <= MAX_INDEX && listed.every(validId));
      const current = new Set(listed);
      check(batch.every(([name]) => current.has(name)), 'Unconfirmed sync upload');
    }
    sent += count;
    const cleanup = [];
    for (const [name] of batch) {
      present.add(name);
      confirmed.add(local.get(name).id);
      if (replacements.has(name)) cleanup.push(name);
    }
    await prune(exchange, crypto, present, replacements, cleanup);
  }
  await onConfirmed?.([...confirmed]);
  if (replacements.size) return { sent, received, purgePending: replacements.size };
  return { sent, received };
}

export function createRelay({ token, purgeToken, dir }) {
  validateToken(token);
  validatePurgeToken(purgeToken, token);
  const store = directory(dir);
  const hash = value => createHash('sha256').update(value).digest();
  const expected = hash('Bearer ' + token);
  return createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (!timingSafeEqual(expected, hash(req.headers.authorization ?? ''))) return send(401, 'Unauthorized');
    try {
      if (req.method === 'GET' && req.url === '/v1/list') {
        if (purgeToken) res.setHeader('X-Hecue-Purge', 'v1');
        return send(200, await store.list());
      }
      const purge = req.url === '/v1/purge' && Boolean(purgeToken);
      if (req.method !== 'POST' || (!purge && !['/v1/read', '/v1/write'].includes(req.url))) return send(404, 'Not found');
      if (Number(req.headers['content-length']) > MAX_WIRE) return send(413, 'Request too large');
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, 'Expected JSON');
      const items = await readJSON(req);
      if (purge) {
        const proof = req.headers['x-hecue-purge-proof'];
        if (!validId(proof) || !timingSafeEqual(Buffer.from(proof, 'hex'), purgeProof(purgeToken, items))) {
          return send(403, 'Purge proof required');
        }
        return send(200, await store.purge(items));
      }
      const result = req.url === '/v1/read' ? await store.read(items) : await store.write(items);
      send(200, result);
    } catch (err) {
      send(err.code ? 500 : 400, 'Cannot process sync request');
    }
  });
}
