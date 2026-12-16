import assert from 'node:assert/strict';
import {
  appendFileSync, linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync,
  truncateSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createAutoCapture } from '../src/auto-capture.mjs';
import { createSetup } from '../src/setup.mjs';
import { openStore } from '../src/store.mjs';

const codex = '.codex/sessions/2026/12/02/';
const claude = '.claude/projects/private-project/';
const cursor = '.cursor/projects/private-project/agent-transcripts/';
const project = 'Personal';
const json = row => JSON.stringify(row) + '\n';
const prompt = message => json({ type: 'event_msg', payload: { type: 'user_message', message } });
const claudeRow = content => json({ type: 'user', message: { content } });
const cursorRow = content => json({ role: 'user', content });

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'hecue-auto-'));
  const archive = join(home, 'archive', 'history.sqlite');
  const store = openStore(archive);
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  function manager(live = false, db = store) {
    const capture = createAutoCapture(db, { home, live });
    t.after(() => capture.close());
    return capture;
  }
  function write(name, text) {
    const file = join(home, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  }
  return { home, store, archive, manager, write };
}

test('opt-in starts at the end of every detected file, even outside the twelve preview choices', t => {
  const { home, store, manager, write } = fixture(t);
  const capture = manager();
  const source = 'codex';
  const meta = json({ type: 'session_meta', payload: { id: 'private-id' } });
  const file = write(codex + 'private-name.jsonl', meta + prompt('old prompt'));
  utimesSync(file, 1000, 1000);
  for (let i = 0; i < 15; i++) write(codex + i + '.jsonl', prompt('old ' + i));
  assert.deepEqual(capture.scan(), { rules: [] });
  capture.enable({ source, project });
  assert.equal(capture.scan().rules[0].captured, 0);
  appendFileSync(file, prompt('new question api_key=sensitivevalue'));
  write(claude + 'other.jsonl', claudeRow('off'));
  const { rules } = capture.scan();
  assert.deepEqual(rules.map(r => [r.source, r.project, r.captured, r.error]), [[source, project, 1, null]]);
  assert.ok(rules[0].lastCapture);
  assert.doesNotMatch(JSON.stringify(rules), /private|jsonl|question|api_key|\.codex/);
  assert.ok(!JSON.stringify(rules).includes(home));
  assert.equal(store.status().messages, 1);
  assert.equal(store.outbound()[0].text, 'new question api_key=[redacted]');
  assert.equal(capture.scan().rules[0].captured, 1);
  const setup = createSetup(store, { home });
  const { id } = setup.discover().sources[0].files.find(f => f.name === 'private-name.jsonl');
  const { previewId } = setup.preview({ id, project });
  assert.equal(setup.importFile({ id, project, previewId }).imported, 1);
  assert.equal(store.status().sessions, 1);
  assert.equal(store.status().messages, 2);
});

test('partial lines, hidden Codex context and split visible copies do not leak or duplicate turns', t => {
  const { store, manager, write } = fixture(t);
  const capture = manager();
  const meta = json({ type: 'session_meta', payload: { id: 'main' } });
  const old = prompt('partly written before consent');
  const file = write(codex + 'rollout.jsonl', meta + old.slice(0, -5));
  capture.enable({ source: 'codex', project });
  appendFileSync(file, old.slice(-5) + json({
    type: 'response_item', payload: { type: 'message', role: 'user', content: 'model input' },
  }));
  const next = prompt('next');
  appendFileSync(file, next.slice(0, -5));
  capture.scan();
  assert.equal(store.status().messages, 0);
  appendFileSync(file, next.slice(-5));
  capture.scan();
  assert.equal(store.status().messages, 1);
  appendFileSync(file, json({ type: 'event_msg', payload: {
    type: 'item_completed', item: { type: 'UserMessage', id: 'native', text: 'next' },
  } }));
  write(codex + 'child.jsonl', json({ type: 'session_meta', payload: { source: 'subagent' } }) + prompt('child'));
  capture.scan();
  assert.deepEqual(store.outbound().map(m => m.text), ['next']);
});

test('new files and appends while closed are picked up after reopening the same archive', t => {
  const { archive, store, manager, write } = fixture(t);
  const capture = manager();
  const file = write(claude + 'old.jsonl', claudeRow('before').trimEnd());
  capture.enable({ source: 'claude', project });
  appendFileSync(file, '\n' + claudeRow('visible'));
  capture.scan();
  capture.close();
  appendFileSync(file, claudeRow('while closed'));
  write(claude + 'new.jsonl', claudeRow('new chat'));
  capture.scan();
  assert.equal(store.status().messages, 1);
  const reopened = openStore(archive);
  try {
    const resumed = manager(false, reopened);
    assert.equal(resumed.scan().rules[0].captured, 3);
    assert.equal(resumed.scan().rules[0].captured, 3);
    assert.equal(reopened.status().sessions, 2);
    assert.equal(reopened.sessions({ q: 'before' }).total, 0);
    const selector = { id: reopened.sessions({ q: 'visible' }).sessions[0].id };
    reopened.deleteSelection(selector, reopened.previewDeletion(selector).fingerprint);
    appendFileSync(file, claudeRow('future'));
    resumed.scan();
    assert.deepEqual(reopened.outbound().filter(m => m.text).map(m => m.text).sort(), ['future', 'new chat']);
    resumed.close();
  } finally { reopened.close(); }
});

test('Cursor honors per-tool pause, label changes, empty files and distinct transcript directories', t => {
  const { store, manager, write } = fixture(t);
  const capture = manager();
  const peer = manager();
  const source = 'cursor';
  const a = write(cursor + 'a/chat.jsonl', '');
  capture.enable({ source, project });
  peer.scan();
  appendFileSync(a, cursorRow('<user_query>first</user_query>'));
  write(cursor + 'b/chat.jsonl', cursorRow('second'));
  write(cursor + 'export.md', '**User**\nMarkdown export');
  write('.cursor/projects/private-project/misc.jsonl', cursorRow('unrelated'));
  capture.enable({ source, project });
  assert.equal(capture.scan().rules[0].captured, 2);
  assert.equal(store.status().sessions, 2);
  assert.deepEqual(capture.disable({ source }), { rules: [] });
  appendFileSync(a, cursorRow('paused'));
  assert.deepEqual(peer.scan(), { rules: [] });
  capture.enable({ source, project });
  appendFileSync(a, cursorRow('resumed'));
  assert.equal(capture.scan().rules[0].captured, 1);
  capture.enable({ source, project: 'Work' });
  appendFileSync(a, cursorRow('relabelled'));
  assert.equal(peer.scan().rules[0].captured, 1);
  assert.equal(store.sessions({ project: 'Work' }).sessions[0].count, 1);
  assert.equal(store.status().messages, 4);
  assert.equal(store.sessions({ q: 'paused' }).total, 0);
});

test('invalid tools and labels fail, missing roots recover, restored or replaced files start at EOF', t => {
  const { store, manager, write } = fixture(t);
  const capture = manager();
  const source = 'claude';
  for (const value of ['other', '../secret', '__proto__', null, {}]) {
    assert.throws(() => capture.enable({ source: value, project }));
    assert.throws(() => capture.disable({ source: value }));
  }
  for (const label of [null, '', '\n', 'a'.repeat(129)]) {
    assert.throws(() => capture.enable({ source, project: label }));
  }
  assert.equal(capture.enable({ source, project }).rules[0].error, 'unavailable');
  const file = write(claude + 'restored.jsonl', claudeRow('historic'));
  utimesSync(file, 100, 100);
  assert.equal(capture.scan().rules[0].error, null);
  appendFileSync(file, claudeRow('after restore'));
  capture.scan();
  renameSync(file, file + '.old');
  writeFileSync(file, claudeRow('replacement'));
  capture.scan();
  appendFileSync(file, claudeRow('after replacement'));
  capture.scan();
  writeFileSync(file, claudeRow('rewritten') + claudeRow('also rewritten') + claudeRow('extra'));
  capture.scan();
  assert.deepEqual(store.outbound().map(m => m.text).sort(), ['after replacement', 'after restore']);
  truncateSync(write(claude + 'oversized.jsonl', ''), 16 * 1024 * 1024 + 1);
  assert.equal(capture.scan().rules[0].error, 'limit');
});

test('linked, hidden and unrelated files stay out of the archive', { skip: process.platform === 'win32' }, t => {
  const { home, store, manager, write } = fixture(t);
  const capture = manager();
  capture.enable({ source: 'claude', project });
  const path = write('elsewhere/content.jsonl', claudeRow('private'));
  write(claude + 'agent-child.jsonl', claudeRow('agent'));
  write(claude + '.hidden.jsonl', claudeRow('hidden'));
  linkSync(path, join(home, claude, 'linked.jsonl'));
  symlinkSync(path, join(home, claude, 'symlink.jsonl'));
  symlinkSync(dirname(path), join(home, '.claude/projects/link'));
  capture.scan();
  assert.equal(store.status().messages, 0);
});

test('catch-up is bounded, recovers its cursor on restart and writes nothing on idle scans', t => {
  const { store, manager, write } = fixture(t);
  const capture = manager();
  capture.enable({ source: 'claude', project });
  write(claude + 'sensitive-filename.jsonl', Array.from({ length: 1025 }, (_, i) => claudeRow('sample ' + i)).join(''));
  assert.equal(capture.scan().rules[0].captured, 1000);
  capture.close();
  const resumed = manager();
  assert.equal(resumed.scan().rules[0].captured, 1025);
  assert.doesNotMatch(store.setting('autoCapture.claude.cursors'), /sensitive|sample|jsonl|private-project/);
  const writes = t.mock.method(store, 'set');
  assert.equal(resumed.scan().rules[0].captured, 1025);
  assert.equal(writes.mock.callCount(), 0);
  assert.equal(store.status().messages, 1025);
});

test('the live loop follows recent files and stops on close', async t => {
  const { store, manager, write } = fixture(t);
  const capture = manager(true);
  const file = write(codex + 'now.jsonl', prompt('before'));
  capture.enable({ source: 'codex', project });
  capture.scan();
  appendFileSync(file, prompt('live'));
  for (let i = 0; i < 50 && !store.status().messages; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(store.status().messages, 1);
  capture.close();
  appendFileSync(file, prompt('stopped'));
  capture.scan();
  assert.equal(store.status().messages, 1);
});
