import { createHash } from 'node:crypto';
import { eraseId } from './erase-id.mjs';

const hex = /^[a-f0-9]{64}$/;
const day = 86_400_000;
const validDays = n => Number.isInteger(n) && n >= 1 && n <= 36500;
const validId = value => typeof value === 'string' && hex.test(value);

// Markers contain only hashes. They survive restarts and permanently suppress
// the same message ID, including reimports by an older client on this database.
export function archiveControls(db, setting, set) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS erasures(id TEXT PRIMARY KEY, messageId TEXT UNIQUE NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS confirmed(id TEXT PRIMARY KEY) STRICT;
    CREATE TRIGGER IF NOT EXISTS skipErased BEFORE INSERT ON messages
      WHEN EXISTS (SELECT 1 FROM erasures WHERE messageId=new.id)
      BEGIN SELECT RAISE(IGNORE); END;
  `);
  const remember = db.prepare('INSERT OR IGNORE INTO erasures VALUES (?,?)');
  const forget = db.prepare('DELETE FROM messages WHERE id=?');
  const unconfirm = db.prepare('DELETE FROM confirmed WHERE id=?');
  const confirm = db.prepare('INSERT OR IGNORE INTO confirmed VALUES (?)');

  function transaction(task) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = task();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function erase(messageId, id = eraseId(messageId)) {
    const { changes } = remember.run(id, messageId);
    forget.run(messageId);
    unconfirm.run(messageId);
    return changes === 1;
  }

  function receiveErasure(event) {
    if (event.type !== 'erase' || !validId(event.messageId) || event.id !== eraseId(event.messageId) ||
        Object.keys(event).length !== 3) throw new Error('Invalid erasure marker');
    return transaction(() => {
      const added = erase(event.messageId, event.id);
      confirm.run(event.id);
      return added;
    });
  }

  // Select whole inactive conversations, never the old half of an active chat.
  function selection(selector, now) {
    if (!selector || Object.keys(selector).length !== 1) throw new Error('Choose one deletion scope');
    const { id, days } = selector;
    let rows;
    if (validId(id)) {
      rows = db.prepare('SELECT id,sessionId FROM messages WHERE sessionId=? ORDER BY id').all(id);
    } else if (validDays(days)) {
      const cutoff = new Date(now - days * day).toISOString();
      rows = db.prepare(`SELECT id,sessionId FROM messages WHERE sessionId IN
        (SELECT sessionId FROM messages GROUP BY sessionId HAVING max(at) < ?) ORDER BY id`).all(cutoff);
    } else throw new Error('Provide a conversation ID or 1–36500 days');
    const signature = createHash('sha256').update(JSON.stringify(selector));
    const threads = new Set();
    for (const row of rows) {
      signature.update(row.id);
      threads.add(row.sessionId);
    }
    return { rows, fingerprint: signature.digest('hex'), sessions: threads.size, messages: rows.length };
  }

  function previewDeletion(selector, now = Date.now()) {
    const { fingerprint, sessions, messages } = selection(selector, now);
    return { fingerprint, sessions, messages };
  }

  function remove(selector, now, fingerprint) {
    const current = selection(selector, now);
    if (fingerprint !== undefined && fingerprint !== current.fingerprint) {
      throw Object.assign(new Error('History changed. Preview again.'), { code: 'STALE' });
    }
    for (const row of current.rows) erase(row.id);
    return { messages: current.messages, sessions: current.sessions };
  }

  function deleteSelection(selector, fingerprint, enableRetention = false) {
    if (!validId(fingerprint) || (enableRetention && !validDays(selector.days))) throw new Error('Preview required');
    return transaction(() => {
      const result = remove(selector, Date.now(), fingerprint);
      if (enableRetention) set('retentionDays', String(selector.days));
      return result;
    });
  }

  function retentionDays() {
    const days = Number(setting('retentionDays'));
    return validDays(days) ? days : null;
  }

  function applyRetention(now = Date.now()) {
    if (!retentionDays()) return { messages: 0, sessions: 0 };
    return transaction(() => {
      const days = retentionDays();
      return days ? remove({ days }, now) : { messages: 0, sessions: 0 };
    });
  }

  function syncStatus() {
    const lastSuccess = setting('lastSync') ?? null;
    const saved = JSON.parse(setting('syncStatus') || '{}');
    const devices = db.prepare(`SELECT device,count(*) messages,max(at) lastMessageAt,
      sum(CASE WHEN local=1 AND confirmed.id IS NULL THEN 1 ELSE 0 END) pending
      FROM messages LEFT JOIN confirmed ON messages.id=confirmed.id GROUP BY device ORDER BY device`).all();
    const deletedPending = db.prepare('SELECT count(*) n FROM erasures LEFT JOIN confirmed USING(id) WHERE confirmed.id IS NULL').get().n;
    const status = {
      state: lastSuccess ? 'ok' : 'never', lastAttempt: null, sent: 0, received: 0, mode: null,
      error: null, purgePending: 0, ...saved, lastSuccess, devices, deletedPending,
      pending: devices.reduce((sum, d) => sum + d.pending, 0),
    };
    if (status.state === 'syncing' && Date.now() - Date.parse(status.lastAttempt) > 15 * 60_000) {
      status.state = 'error';
      status.error = 'interrupted';
    }
    return status;
  }

  // Record only confirmed IDs. A concurrent capture after the sync snapshot
  // or an interrupted exchange must never appear to have been uploaded.
  function confirmSynced(ids) {
    const accepted = new Set(ids);
    transaction(() => {
      const waiting = db.prepare(`SELECT id FROM messages LEFT JOIN confirmed USING(id)
        WHERE local=1 AND confirmed.id IS NULL UNION ALL
        SELECT id FROM erasures LEFT JOIN confirmed USING(id) WHERE confirmed.id IS NULL`).all();
      for (const { id } of waiting) if (accepted.has(id)) confirm.run(id);
    });
  }

  return {
    receiveErasure, previewDeletion, deleteSelection, applyRetention, retentionDays,
    disableRetention: () => db.prepare("DELETE FROM settings WHERE name='retentionDays'").run(),
    erasedIds: () => db.prepare('SELECT messageId FROM erasures').all().map(e => e.messageId),
    syncStatus, confirmSynced,
  };
}
