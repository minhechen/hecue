// The relay and sync drive see only opaque object names and AEAD envelopes.
import {
  createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync,
  randomBytes, timingSafeEqual,
} from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

const ID = /^[0-9a-f]{64}$/;
const FORMAT = 'ai-context-hub-v1';
const MAX_EVENT = 4 * 1024 * 1024;
const MAX_BOX = 4 * Math.ceil((MAX_EVENT + 28) / 3);
const MAX_WIRE = 8 * 1024 * 1024;
const MAX_BATCH = 128;
const MAX_OBJECTS = 100_000;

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
    'Set AI_CONTEXT_HUB_TOKEN to a separate 16–256 character URL-safe token.');
}

function vault(key) {
  check(typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key)
    && Buffer.from(key, 'base64url').toString('base64url') === key,
  'Set AI_CONTEXT_HUB_KEY to a 32-byte base64url key from ai-context-hub keygen.');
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
      throw new Error('Cannot authenticate sync object. Check AI_CONTEXT_HUB_KEY and the integrity of the exchange.');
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

async function readBox(path) {
  const info = await lstat(path);
  check(info.isFile() && info.size <= MAX_BOX, 'Invalid sync object file');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const box = await file.readFile('utf8');
    check(validBox(box), 'Invalid sync object encoding');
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
      if (!/^[a-f0-9]{64}\.ach$/.test(item.name)) continue;
      check(item.isFile(), 'Invalid sync object path');
      ids.push(item.name.slice(0, 64));
    }
    check(ids.length <= MAX_OBJECTS, 'Exchange exceeds 100,000 objects');
    return ids;
  }
  async function read(ids) {
    check(validBatch(ids) && ids.every(validId));
    await ready();
    let size = 0;
    const result = [];
    for (const id of ids) {
      const box = await readBox(join(root, id + '.ach'));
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
      if (await publish(join(root, id + '.ach'), box)) count++;
    }
    return count;
  }
  return { list, read, write };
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

function remote(target, token) {
  const url = new URL(target);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  check(url.protocol === 'https:' || (url.protocol === 'http:' && local),
    'Relay requires HTTPS except on loopback');
  check(!url.username && !url.password && !url.search && !url.hash,
    'Relay URL must not include credentials, query parameters or a fragment');
  validateToken(token);

  async function call(route, payload) {
    const response = await fetch(url.href.replace(/\/+$/, '') + '/v1/' + route, {
      method: payload ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Sync relay returned HTTP ' + response.status);
    }
    return readJSON(response.body);
  }
  return { list: () => call('list'), read: ids => call('read', ids), write: batch => call('write', batch) };
}

export async function sync({ target, key, token, events, known, receive, readEvent }) {
  check(typeof target === 'string' && target.trim(), 'Specify a directory or relay URL');
  const crypto = vault(key);
  const viaURL = /^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target);
  if (viaURL) check(token !== key, 'AI_CONTEXT_HUB_TOKEN must differ from AI_CONTEXT_HUB_KEY');
  const exchange = viaURL ? remote(target, token) : directory(target);
  const local = new Map(events.map(event => [crypto.name(event.id), event]));
  const seen = new Set(local.keys());
  for (const id of known) seen.add(crypto.name(id));

  const ids = await exchange.list();
  check(Array.isArray(ids) && ids.length <= MAX_OBJECTS && ids.every(validId), 'Invalid sync index');
  const present = new Set(ids);
  const missing = [...present].filter(id => !seen.has(id));
  const outgoing = [...local.keys()].filter(id => !present.has(id));
  let sent = 0;
  let received = 0;

  // Pull first. Detect wrong keys before publishing into an existing exchange.
  for (let i = 0; i < missing.length;) {
    const request = missing.slice(i, i + MAX_BATCH);
    const rows = await exchange.read(request);
    check(validBatch(rows) && rows.length <= request.length);
    for (const row of rows) {
      check(Array.isArray(row) && row.length === 2 && row[0] === missing[i]);
      if (await receive(crypto.unseal(row[0], row[1]))) received++;
      i++;
    }
  }

  check(present.size + outgoing.length <= MAX_OBJECTS, 'Exchange exceeds 100,000 objects');
  for (let i = 0; i < outgoing.length;) {
    let size = 0;
    const batch = [];
    while (i < outgoing.length && batch.length < MAX_BATCH) {
      const id = outgoing[i];
      const entry = local.get(id);
      const box = crypto.seal(id, readEvent ? readEvent(entry.id) : entry);
      size += box.length + 80;
      if (size > MAX_WIRE) break;
      batch.push([id, box]);
      i++;
    }
    const count = await exchange.write(batch);
    check(Number.isInteger(count) && count >= 0 && count <= batch.length);
    sent += count;
  }
  return { sent, received };
}

export function createRelay({ token, dir }) {
  validateToken(token);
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
      if (req.method === 'GET' && req.url === '/v1/list') return send(200, await store.list());
      if (req.method !== 'POST' || !['/v1/read', '/v1/write'].includes(req.url)) return send(404, 'Not found');
      if (Number(req.headers['content-length']) > MAX_WIRE) return send(413, 'Request too large');
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, 'Expected JSON');
      const items = await readJSON(req);
      const result = req.url === '/v1/read' ? await store.read(items) : await store.write(items);
      send(200, result);
    } catch (err) {
      send(err.code ? 500 : 400, 'Cannot process sync request');
    }
  });
}
