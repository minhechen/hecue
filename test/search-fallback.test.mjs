import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openStore } from '../src/store.mjs';

function archive(t) {
  const folder = mkdtempSync(join(tmpdir(), 'hecue-search-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return join(folder, 'history.sqlite');
}

function withoutFts(t, path) {
  const exec = DatabaseSync.prototype.exec;
  const mock = t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    if (/CREATE\s+(?:TEMP(?:ORARY)?\s+)?VIRTUAL\s+TABLE\b[\s\S]*?USING\s+fts5\b/i.test(sql)) {
      throw new Error('no such module: fts5');
    }
    return exec.call(this, sql);
  });
  try {
    return openStore(path);
  } finally {
    mock.mock.restore();
  }
}

test('search works without FTS5 and covers prior messages when the store reopens', t => {
  const path = archive(t);
  const opts = { source: 'codex', project: 'Orbit' };
  const prompt = { session: 'a', role: 'user', nativeId: '1', text: 'Offline 中文检索 100%' };
  const reply = { session: 'a', role: 'assistant', nativeId: '2', text: 'Local index' };
  const fallback = withoutFts(t, path);
  try {
    assert.equal(fallback.add([prompt, reply], opts), 2);
    assert.equal(fallback.add([prompt], opts), 0);
    for (const q of ['offline 中文检', '中文', 'OFFLINE 100%', 'index']) {
      assert.equal(fallback.sessions({ q }).total, 1, q);
    }
    assert.equal(fallback.sessions({ q: 'offline index' }).total, 0);
    const [hit] = fallback.sessions({ q: '中文 index', match: 'thread' }).sessions;
    assert.equal(hit.snippet, reply.text);
    assert.equal(hit.matchOffset, 1);
    assert.equal(fallback.sessions({ q: 'offline', project: 'Atlas' }).total, 0);
  } finally {
    fallback.close();
  }

  // On Node builds with FTS5 this now exercises a brand-new index over old rows.
  // On builds without it, this also verifies that fallback survives a restart.
  const reopened = openStore(path);
  try {
    assert.equal(reopened.sessions({ q: 'OFFLINE 中文检索' }).total, 1);
    assert.equal(reopened.sessions({ q: '中文 index', match: 'thread' }).sessions[0].snippet, reply.text);
    assert.equal(reopened.add([{ ...prompt, session: 'b', text: 'Offline sync' }], opts), 1);
    assert.equal(reopened.sessions({ q: 'offline' }).total, 2);
    assert.equal(reopened.sessions({ q: 'sync' }).total, 1);
  } finally {
    reopened.close();
  }
});

test('a deletion without FTS survives rowid reuse, reimport and index rebuild', t => {
  const path = archive(t);
  const opts = { source: 'codex', project: 'Orbit' };
  const row = { session: 'one', role: 'user', nativeId: '1', text: 'discarded' };
  const reader = openStore(path);
  try {
    reader.add([row], opts);
    const writer = withoutFts(t, path);
    try {
      const { id } = writer.sessions({ q: 'discarded' }).sessions[0];
      writer.deleteSelection({ id }, writer.previewDeletion({ id }).fingerprint);
      assert.equal(reader.sessions({ q: 'discarded' }).total, 0);
      reader.add([{ ...row, session: 'two', text: 'retained' }], opts);
      assert.equal(reader.sessions({ q: 'retained' }).total, 1);
    } finally {
      writer.close();
    }
  } finally {
    reader.close();
  }
  const rebuilt = openStore(path);
  try {
    assert.equal(rebuilt.add([row], opts), 0);
    assert.equal(rebuilt.sessions({ q: 'discarded' }).total, 0);
    assert.equal(rebuilt.sessions({ q: 'retained' }).total, 1);
  } finally {
    rebuilt.close();
  }
});

test('an open reader sees fallback writes and a restart restores the shared index', t => {
  const path = archive(t);
  const opts = { source: 'claude', project: 'Atlas' };
  const row = { session: 'old', role: 'user', nativeId: '1', text: 'Shared history' };
  const reader = openStore(path);
  try {
    reader.add([row], opts);
    assert.equal(reader.sessions({ q: 'shared' }).total, 1);
    const writer = withoutFts(t, path);
    try {
      writer.add([{ ...row, session: 'new', text: 'Shared fallback' }], opts);
      assert.equal(writer.sessions({ q: 'shared' }).total, 2);
      assert.equal(reader.sessions({ q: 'fallback' }).total, 1);
      reader.add([{ ...row, session: 'last', text: 'Shared tail' }], opts);
      assert.equal(writer.sessions({ q: 'shared' }).total, 3);
    } finally {
      writer.close();
    }
  } finally {
    reader.close();
  }

  const reopened = openStore(path);
  try {
    assert.equal(reopened.sessions({ q: 'shared' }).total, 3);
    assert.equal(reopened.sessions({ q: 'fallback' }).total, 1);
  } finally {
    reopened.close();
  }
  // Verify actual backfill on FTS-enabled builds, even if scans would still work.
  const db = new DatabaseSync(path);
  try {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='search'").get()) {
      assert.equal(db.prepare("SELECT count(*) AS n FROM search WHERE search MATCH 'shared'").get().n, 3);
    }
  } finally {
    db.close();
  }
});
