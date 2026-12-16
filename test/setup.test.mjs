import assert from 'node:assert/strict';
import {
  linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { parseTranscript } from '../src/capture.mjs';
import { createSetup, openBrowser } from '../src/setup.mjs';
import { openStore } from '../src/store.mjs';

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'hecue-setup-'));
  const store = openStore();
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  function write(name, text = 'not a transcript') {
    const path = join(home, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  }
  return { home, store, write, ...createSetup(store, { home }) };
}

const codex = '.codex/sessions/2026/12/02/rollout-a.jsonl';
const claude = '.claude/projects/local-project/';
const cursor = '.cursor/projects/local-project/agent-transcripts/';
const project = 'Atlas';
const prompt = text => JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: text } });

test('suggestions reveal limited metadata, skip unrelated files and never populate the archive', t => {
  const { home, store, write, discover } = fixture(t);
  assert.ok(discover().sources.every(s => !s.detected && !s.files.length));
  write(codex, prompt('sensitive contents'));
  write('.codex/sessions/.hidden/bad.jsonl');
  write('.codex/sessions/.hidden.jsonl');
  write('.codex/sessions/subagents/bad.jsonl');
  write('.codex/sessions/fake\u202e.jsonl');
  write('.codex/sessions/empty.jsonl', '');
  truncateSync(write('.codex/sessions/large.jsonl'), 16 * 1024 * 1024 + 1);
  write(claude + 'agent-test.jsonl');
  write(claude + 'id/subagents/bad.jsonl');
  write(claude + 'config.json');
  write('.cursor/projects/local-project/notes.md');
  write(cursor + 'session-a/transcript.jsonl');
  write(cursor + 'session-b/subagents/bad.jsonl');
  write(cursor + 'session-c/raw.txt');
  const result = discover();
  assert.deepEqual(result.sources.map(s => [s.source, s.detected, s.files.map(f => f.name)]), [
    ['codex', true, ['rollout-a.jsonl']], ['claude', true, []], ['cursor', true, ['transcript.jsonl']],
  ]);
  assert.equal(result.sources[0].files[0].size, Buffer.byteLength(prompt('sensitive contents')));
  assert.ok(Number.isFinite(Date.parse(result.sources[0].files[0].modifiedAt)));
  assert.ok(!JSON.stringify(result).includes(home));
  assert.doesNotMatch(JSON.stringify(result), /local-project|sensitive contents|\.codex/);
  assert.equal(store.status().messages, 0);
});

test('only the newest twelve candidates per tool get opaque IDs valid for this setup instance', t => {
  const { home, store, write, discover, preview } = fixture(t);
  for (let i = 0; i < 15; i++) {
    const file = write(claude + i + '.jsonl');
    utimesSync(file, 1000 + i, 1000 + i);
  }
  const { files } = discover().sources[1];
  assert.deepEqual(files.map(f => f.name), Array.from({ length: 12 }, (_, i) => (14 - i) + '.jsonl'));
  const { id } = files[0];
  assert.throws(() => preview({ id: join(home, claude, '14.jsonl'), project }), /Select/);
  assert.throws(() => createSetup(store, { home }).preview({ id, project }), /Select/);
  discover();
  assert.throws(() => preview({ id, project }), /Select/);
});

test('preview is redacted, read-only and bound to the reviewed file, project and one import', t => {
  const { store, write, discover, preview, importFile } = fixture(t);
  const text = prompt('Question api_key=example1234567890 ' + 'a'.repeat(300));
  write(codex, text);
  write(claude + 'unselected.jsonl', JSON.stringify({ type: 'user', message: { content: 'other' } }));
  const { sources } = discover();
  const { id } = sources[0].files[0];
  for (const invalid of [undefined, 1, [], ' ', 'a\nb', 'a'.repeat(129)]) {
    assert.throws(() => preview({ id, project: invalid }), /project/);
  }
  assert.throws(() => importFile({ id, project }), /Preview/);
  const review = preview({ id, project });
  assert.equal(review.messages, 1);
  assert.equal(review.sessions, 1);
  assert.ok(review.sample.length <= 180);
  assert.match(review.sample, /\[redacted\]/);
  assert.doesNotMatch(JSON.stringify(review), /example1234567890/);
  assert.throws(() => importFile({ id: sources[1].files[0].id, project, previewId: review.previewId }), /Preview/);
  assert.throws(() => importFile({ id, project: 'Other', previewId: review.previewId }), /Preview/);
  assert.throws(() => importFile({ id, project, previewId: review.previewId }), /Preview/);
  assert.equal(store.status().messages, 0);
  const { previewId } = preview({ id, project });
  const { imported, sessionId } = importFile({ id, project, previewId });
  assert.equal(imported, 1);
  assert.equal(store.conversation(sessionId).session.project, project);
  assert.equal(store.sessions({ q: 'example1234567890' }).total, 0);
  assert.throws(() => importFile({ id, project, previewId }), /Preview/);
  assert.equal(store.add(parseTranscript('codex', text, 'rollout-a.jsonl'), { source: 'codex', project }), 0);
  assert.equal(store.status().messages, 1);
});

test('replacement, changes and expired previews require a fresh review before any write', t => {
  const { store, write, preview, discover, importFile } = fixture(t);
  const file = write(codex, prompt('alpha'));
  const { id } = discover().sources[0].files[0];
  const token = () => ({ id, project, previewId: preview({ id, project }).previewId });
  const clock = t.mock.method(Date, 'now', () => 1);
  const old = token();
  clock.mock.mockImplementation(() => 1 + 5 * 60 * 1000);
  assert.throws(() => importFile(old), /Preview/);
  const next = token();
  writeFileSync(file, prompt('bravo'));
  assert.throws(() => importFile(next), /changed/);
  const { id: newId } = discover().sources[0].files[0];
  renameSync(file, file + '.old');
  write(codex, prompt('other'));
  assert.throws(() => preview({ id: newId, project }), /changed/);
  assert.equal(store.status().messages, 0);
});

test('Claude multi-session files return the latest conversation and obey native IDs on reimport', t => {
  const { store, write, preview, discover, importFile } = fixture(t);
  const rows = ['2026-11-02', '2026-10-01'].map(timestamp =>
    JSON.stringify({ timestamp, sessionId: timestamp, type: 'user', message: { content: timestamp } })).join('\n');
  write(claude + 'chat.jsonl', rows);
  const { id } = discover().sources[1].files[0];
  const review = preview({ id, project });
  assert.equal(review.sessions, 2);
  const { imported, sessionId } = importFile({ id, project, previewId: review.previewId });
  assert.equal(imported, 2);
  assert.equal(store.conversation(sessionId).messages[0].text, '2026-11-02');
  assert.equal(store.add(parseTranscript('claude', rows, 'other.jsonl'), { project, source: 'claude' }), 0);
});

test('Cursor UUID exports retain CLI identity and generic filenames stay distinct across folders', t => {
  const { store, write, preview, discover, importFile } = fixture(t);
  const name = '98d8c710-822e-4550-9d71-02066758310e.jsonl';
  const text = JSON.stringify({ role: 'user', content: 'hello' });
  write(cursor + name, text);
  write(cursor + 'a/chat.md', '**User**\ntrip');
  write(cursor + 'b/chat.md', '**User**\nGPX');
  for (const expected of [1, 0]) {
    for (const { id } of discover().sources[2].files) {
      const { previewId } = preview({ id, project });
      assert.equal(importFile({ id, project, previewId }).imported, expected);
    }
  }
  assert.equal(store.add(parseTranscript('cursor', text, name), { source: 'cursor', project }), 0);
  assert.equal(store.status().sessions, 3);
  assert.equal(store.sessions({ q: 'trip GPX', match: 'thread' }).total, 0);
});

test('discovery and read checks reject linked files and symlinked directories', { skip: process.platform === 'win32' }, t => {
  const { home, store, write, discover, preview, importFile } = fixture(t);
  const other = write('other/secret.jsonl', prompt('not selected'));
  const path = write(codex, prompt('original'));
  symlinkSync(join(home, 'other'), join(home, '.claude'));
  symlinkSync(join(home, 'other'), join(dirname(path), 'child'));
  symlinkSync(other, join(dirname(path), 'linked.jsonl'));
  linkSync(other, join(dirname(path), 'hardlink.jsonl'));
  const { sources } = discover();
  assert.equal(sources[1].detected, false);
  assert.equal(sources[0].files.length, 1);
  const { id } = sources[0].files[0];
  const { previewId } = preview({ id, project });
  const parent = dirname(path);
  renameSync(parent, parent + '-old');
  symlinkSync(parent + '-old', parent);
  assert.throws(() => importFile({ id, project, previewId }), /changed/);
  assert.equal(store.status().messages, 0);
});

test('browser helper refuses non-local or untrusted launch arguments', async () => {
  for (const url of ['https://example.org', 'file:///tmp/example', 'http://127.0.0.1:1/;open', 'http://127.0.0.1:1/@example.org']) {
    assert.equal(await openBrowser(url), false);
  }
});
