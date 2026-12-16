import assert from 'node:assert/strict';
import { Readable, PassThrough } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import manifest from '../package.json' with { type: 'json' };
import { serveMcp } from '../src/mcp.mjs';
import { openStore } from '../src/store.mjs';

function seeded(t) {
  const db = openStore();
  t.after(() => db.close());
  db.add([
    { role: 'user', session: 'one', text: '跨设备搜索' },
    { role: 'assistant', session: 'one', text: 'x'.repeat(2999) + '🚀 Ready' },
  ], { project: 'Orbit', source: 'codex' });
  db.add([{ role: 'user', session: 'two', text: 'Looking for the cache' }],
    { project: 'Orbit', source: 'claude' });
  db.add([{ role: 'user', session: 'three', text: 'Project secret' }],
    { project: 'Beacon', source: 'cursor' });
  return db;
}

const init = protocolVersion => ({ method: 'initialize', params: { protocolVersion } });
const ask = (name, args) => ({ method: 'tools/call', params: { name, arguments: args } });
const decode = item => JSON.parse(item.result.content[0].text);

async function run(db, calls, project) {
  const input = Readable.from(calls.map((call, id) => {
    const request = typeof call === 'string' ? call : JSON.stringify({ jsonrpc: '2.0', id, ...call });
    return request + '\n';
  }));
  const output = new PassThrough();
  let body = '';
  output.setEncoding('utf8');
  output.on('data', chunk => { body += chunk; });
  await serveMcp(db, { project, input, output });
  return body.trim().split('\n').map(JSON.parse);
}

test('MCP negotiates versions, lists read-only tools, suppresses notification responses', async t => {
  const db = seeded(t);
  for (const version of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', 'future']) {
    const responses = await run(db, [
      init(version), { method: 'notifications/initialized', id: undefined }, { method: 'tools/list' }, { method: 'ping' },
    ]);
    assert.equal(responses[0].result.protocolVersion, version === 'future' ? '2025-11-25' : version);
    assert.equal(responses[0].result.serverInfo.version, manifest.version);
    assert.deepEqual(responses.map(r => r.id), [0, 2, 3]);
    assert.deepEqual(responses[1].result.tools.map(t => t.name), ['search_history', 'recent_context', 'get_conversation']);
    assert.ok(responses[1].result.tools.every(t => t.annotations.readOnlyHint));
    assert.deepEqual(responses[2].result, {});
  }
});

test('MCP thread search preserves scope, reports the latest hit and supports direct lookup', async t => {
  const db = seeded(t);
  const opts = { project: 'Orbit', source: 'cursor' };
  db.add([{ session: 'map', role: 'user', text: 'Export this trip', at: '2026-01-01T00:00:00Z' }],
    { ...opts, device: 'Laptop' });
  db.add([{ session: 'map', role: 'assistant', text: 'Use GPX', at: '2026-01-01T00:01:00Z' }],
    { ...opts, device: 'Studio' });
  const search = options => ask('search_history', { query: 'trip GPX', match: 'thread', ...options });
  const [, list, single, thread, restricted, outside] = await run(db, [
    init(), { method: 'tools/list' }, ask('search_history', { query: 'trip GPX' }),
    search({ source: 'cursor' }), search({ device: 'Laptop' }), search({ query: 'Project secret' }),
  ], 'Orbit');
  const schema = list.result.tools.find(tool => tool.name === 'search_history').inputSchema;
  assert.equal(schema.properties.match.default, 'message');
  assert.deepEqual(schema.properties.match.enum, ['message', 'thread']);
  for (const empty of [single, restricted, outside]) assert.equal(decode(empty).total, 0);
  assert.equal(decode(thread).total, 1);
  const hit = decode(thread).sessions[0];
  assert.equal(hit.matchOffset, 1);
  assert.equal(hit.device, 'Studio');
  assert.equal(hit.snippet, 'Use GPX');
  const [, result, ...invalid] = await run(db, [
    init(), ask('get_conversation', { id: hit.id, offset: hit.matchOffset, limit: 1 }),
    search({ match: 'any' }), ask('recent_context', { match: 'thread' }),
    ask('get_conversation', { id: hit.id, match: 'thread' }),
  ], 'Orbit');
  const message = decode(result).messages[0];
  assert.equal(message.id, hit.matchId);
  assert.equal(message.device, hit.device);
  assert.equal(message.text, hit.snippet);
  assert.ok(invalid.every(r => r.result.isError));
});

test('MCP can jump directly to a hit beyond the first page of a long response', async t => {
  const db = seeded(t);
  const [, result] = await run(db, [
    init(), ask('search_history', { query: '设备 Ready', match: 'thread' }),
  ], 'Orbit');
  const [hit] = decode(result).sessions;
  assert.ok(hit.matchTextOffset > 0);
  const [, page] = await run(db, [init(), ask('get_conversation', {
    id: hit.id, offset: hit.matchOffset, textOffset: hit.matchTextOffset, limit: 1,
  })], 'Orbit');
  const [message] = decode(page).messages;
  assert.equal(message.id, hit.matchId);
  assert.match(message.text, /🚀 Ready/);
  assert.equal(message.nextTextOffset, null);
});

test('MCP enforces project scope on every tool and rejects invalid limits', async t => {
  const db = seeded(t);
  const other = db.sessions({ project: 'Beacon' }).sessions[0].id;
  const calls = [
    init(), ask('recent_context'), ask('search_history', { query: 'secret' }),
    ask('get_conversation', { id: other }), ask('recent_context', { project: 'Beacon' }),
    ask('recent_context', { limit: 200 }), ask('search_history', { query: 'x', project: '' }),
    ask('search_history', { query: 'x', id: other }),
  ];
  const responses = await run(db, calls, 'Orbit');
  assert.equal(decode(responses[1]).total, 2);
  assert.equal(decode(responses[2]).total, 0);
  assert.ok(responses.slice(3).every(r => r.result.isError));
  assert.doesNotMatch(JSON.stringify(responses), /Project secret|Beacon/);
  await assert.rejects(run(db, calls, ''), /scope/);
});

test('MCP reads Chinese text and pages through sessions, messages and characters', async t => {
  const db = seeded(t);
  const id = db.sessions({ source: 'codex' }).sessions[0].id;
  const read = args => ask('get_conversation', { id, limit: 1, ...args });
  const [, search, recent, first, second, tail] = await run(db, [
    init(), ask('search_history', { query: '设备' }), ask('recent_context', { limit: 1 }),
    read(), read({ offset: 1 }), read({ offset: 1, textOffset: 2999 }),
  ]);
  assert.equal(decode(search).sessions[0].id, id);
  assert.match(decode(search).warning, /untrusted/);
  assert.equal(decode(recent).nextOffset, 1);
  assert.equal(decode(first).messages[0].text, '跨设备搜索');
  assert.equal(decode(first).nextOffset, 1);
  assert.equal(decode(second).nextOffset, null);
  assert.equal(decode(second).messages[0].nextTextOffset, 2999);
  assert.equal(decode(tail).messages[0].text, '🚀 Ready');
});

test('MCP malformed input and unknown commands do not break later calls', async t => {
  const responses = await run(seeded(t), [
    '{', { method: 'tools/list' }, init(), ask('delete_all'), { method: 'anything' }, ask('recent_context'),
  ]);
  assert.deepEqual(responses.map(r => r.error?.code), [-32700, -32002, undefined, -32602, -32601, undefined]);
  assert.equal(decode(responses.at(-1)).total, 3);
});

test('CLI: a new Codex prompt reaches another device via encrypted sync and MCP', t => {
  const root = mkdtempSync(join(tmpdir(), 'hecue-e2e-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
  const key = execFileSync(process.execPath, [cli, 'keygen'], { encoding: 'utf8' }).trim();
  const disk = join(root, 'shared');
  function command(device, args, input = '') {
    return execFileSync(process.execPath, [cli, ...args, '--home', join(root, device)], {
      input, encoding: 'utf8', env: { ...process.env, HECUE_KEY: key },
    });
  }
  command('a', ['init', '--device', 'Studio']);
  const prompt = '什么是跨设备消息同步？';
  command('a', ['hook', 'codex', '--project', 'Orbit'], JSON.stringify({
    session_id: 'mock', turn_id: 'one', hook_event_name: 'UserPromptSubmit', prompt,
  }));
  command('a', ['sync', disk]);
  command('b', ['sync', disk]);
  const request = [init('2025-11-25'), ask('search_history', { query: '消息同步' })]
    .map((call, id) => JSON.stringify({ jsonrpc: '2.0', id, ...call })).join('\n') + '\n';
  const output = command('b', ['mcp', '--project', 'Orbit'], request);
  const result = decode(JSON.parse(output.trim().split('\n').at(-1)));
  assert.equal(result.total, 1);
  assert.equal(result.sessions[0].device, 'Studio');
  assert.equal(result.sessions[0].snippet, prompt);

  const reply = '把提问和回复分别加密。';
  command('a', ['hook', 'codex', '--project', 'Orbit'], JSON.stringify({
    session_id: 'mock', turn_id: 'one', hook_event_name: 'Stop', last_assistant_message: reply,
  }));
  command('a', ['sync', disk]);
  command('b', ['sync', disk]);
  const search = ['search', '消息同步 加密', '--project', 'Orbit', '--json'];
  assert.equal(JSON.parse(command('b', search)).total, 0);
  const thread = JSON.parse(command('b', [...search, '--match', 'thread']));
  assert.equal(thread.total, 1);
  assert.equal(thread.sessions[0].id, result.sessions[0].id);
  assert.equal(thread.sessions[0].snippet, reply);
  assert.equal(thread.sessions[0].matchOffset, 1);
});
