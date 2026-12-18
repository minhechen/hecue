import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { archiveControls } from './archive.mjs';

export const sources = ['codex', 'claude', 'cursor'];
const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const hex = /^[0-9a-f]{64}$/;
const label = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 128 && !/[\x00-\x1f]/.test(s);
const fields = 'id,sessionId,source,project,device,role,text,at,position';
const order = 'at,position,id';

// The latest matching turn may contain only some of the terms. Search the
// original text before trimming, including code far beyond the first screen.
function excerpt(text, terms) {
  const lower = terms.length ? text.toLowerCase() : '';
  let index = -1;
  for (const term of terms) {
    index = lower.indexOf(term.toLowerCase());
    if (index >= 0) break;
  }
  let start = Math.max(0, index - 55);
  if (start && /[\uDC00-\uDFFF]/.test(text[start])) start--;
  let end = Math.min(start + 240, text.length);
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return { start, snippet: (start ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ') };
}

// A best-effort layer. Keep trusted projects and transcripts separate at the source.
export function redact(text) {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted private key]')
    .replace(/\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{18,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16})\b/g, '[redacted]')
    .replace(/(\bBearer\s+)[\w.+/=-]{12,}/gi, '$1[redacted]')
    .replace(/(\b(?:[\w-]*(?:api[_-]?key|password|secret|token)|HECUE_KEY)["']?\s*[:=]\s*["']?)[^\s"'&,;]{6,}/gi, '$1[redacted]');
}

export function eventFor(row, { source, project, device, position = 0, baseTime = Date.now() }) {
  if (!row.session || typeof row.text !== 'string') throw new Error('Missing session or message');
  const sessionId = digest(source, project, row.session);
  const text = redact(row.text.replaceAll('\0', '')).trim();
  const id = digest(sessionId, row.role, row.nativeId ?? randomUUID(), text);
  const parsed = Date.parse(row.at);
  const at = new Date(Number.isFinite(parsed) ? parsed : baseTime).toISOString();
  return { id, sessionId, source, project, device, role: row.role, text, at, position };
}

// Some Node builds ship SQLite without FTS5. A connection-local trigger lets
// two runtimes share an archive without requiring the same SQLite extensions.
function configureSearch(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DROP TRIGGER IF EXISTS main.addText'); // v0.1.0 persisted the FTS trigger.
    let indexed = true;
    try {
      db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(text,content=messages,content_rowid=rowid,tokenize='trigram')");
      // IF NOT EXISTS can succeed without loading an existing virtual table.
      db.prepare('SELECT rowid FROM search LIMIT 0').all();
    } catch (error) {
      if (!/^no such (module: fts5|tokenizer: trigram)$/i.test(error.message)) throw error;
      indexed = false;
    }
    if (indexed && db.prepare("SELECT 1 FROM settings WHERE name='searchPending'").get()) {
      db.exec("INSERT INTO search(search) VALUES('rebuild'); DELETE FROM settings WHERE name='searchPending'");
    }
    const onInsert = indexed
      ? 'INSERT INTO search(rowid,text) VALUES(new.rowid,new.text)'
      : "INSERT OR IGNORE INTO settings(name,value) VALUES('searchPending','1')";
    // Once a fallback writer changes the row set, even an indexed writer
    // must wait for the rebuild. A deleted rowid may already have been reused.
    const whenReady = indexed ? " WHEN NOT EXISTS (SELECT 1 FROM settings WHERE name='searchPending')" : '';
    db.exec('CREATE TEMP TRIGGER addText AFTER INSERT ON main.messages' + whenReady + ' BEGIN ' + onInsert + '; END');
    const onDelete = indexed
      ? "INSERT INTO search(search,rowid,text) VALUES('delete',old.rowid,old.text)"
      : "INSERT OR IGNORE INTO settings(name,value) VALUES('searchPending','1')";
    db.exec('CREATE TEMP TRIGGER removeText AFTER DELETE ON main.messages' + whenReady + ' BEGIN ' + onDelete + '; END');
    db.exec('COMMIT');
    return indexed;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function contextQueries(db) {
  const readSetting = db.prepare('SELECT value FROM settings WHERE name=?');
  const setting = key => readSetting.get(key)?.value;
  // Pick the newest eligible session and read its tail in one snapshot.
  // A session can contain both received and local messages, so apply the
  // filters to every turn, not just to the one used to choose the session.
  function recentThread({ project, since, until, remoteOnly, excludeSession, skip, limit }) {
    const args = { ':project':project, ':since':since, ':until':until, ':limit':limit };
    const filters = ['project=:project', 'at BETWEEN :since AND :until', "role IN ('user','assistant')"];
    if (remoteOnly) filters.push('local=0');
    if (excludeSession) {
      // A transcript without native session metadata can use its filename.
      const ids = sources.flatMap(source => [excludeSession, excludeSession + '.jsonl', excludeSession + '.md']
        .map(name => digest(source, project, name)));
      filters.push('sessionId NOT IN (' + ids.map((id,i) => {
        args[':id' + i] = id;
        return ':id' + i;
      }).join(',') + ')');
    }
    for (const [i, marker] of skip.entries()) {
      args[':skip' + i] = marker;
      filters.push('instr(text,:skip' + i + ')=0');
    }
    const where = filters.join(' AND ');
    const newest = 'ORDER BY at DESC,position DESC,id DESC';
    // A very short latest thread must not cause a walk of every other chat
    // in the project just to discover there are fewer turns than the limit.
    return db.prepare(`SELECT sessionId,source,device,role,at,substr(text,1,2048) text
      FROM messages INDEXED BY bySession WHERE ${where} AND sessionId=(
        SELECT sessionId FROM messages WHERE ${where} ${newest} LIMIT 1
      ) ${newest} LIMIT :limit`).all(args);
  }

  return { setting, recentThread, close: () => db.close() };
}

// A startup hook should never initialize an archive, build indexes or wait
// behind a long-running writer. The desktop app owns the writable connection.
export function openRestoreReader(path) {
  if (typeof path !== 'string' || !path || path === ':memory:') throw new Error('Expected an existing archive.');
  const db = new DatabaseSync(path, { readOnly:true });
  try {
    db.exec('PRAGMA busy_timeout=500; PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    return contextQueries(db);
  } catch (error) {
    db.close();
    throw error;
  }
}

export function openStore(path = ':memory:') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;");
  db.exec('CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS messages (' +
    'id TEXT PRIMARY KEY, sessionId TEXT NOT NULL, source TEXT NOT NULL, project TEXT NOT NULL,' +
    'device TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL, position INTEGER NOT NULL,' +
    'local INTEGER NOT NULL) STRICT');
  db.exec('CREATE INDEX IF NOT EXISTS bySession ON messages(sessionId,at,position,id)');
  db.exec('CREATE INDEX IF NOT EXISTS byProjectTime ON messages(project,at,position,id)');
  // The implicit rowid in this sparse index tracks insertion order regardless
  // of device clock skew. A purely local archive has no entries to scan.
  db.exec('CREATE INDEX IF NOT EXISTS received ON messages(local) WHERE local=0');
  const indexed = configureSearch(db);
  db.exec('CREATE TRIGGER IF NOT EXISTS sessionBoundary BEFORE INSERT ON messages ' +
    'WHEN (SELECT project<>new.project OR source<>new.source FROM messages WHERE sessionId=new.sessionId LIMIT 1) ' +
    "BEGIN SELECT RAISE(ABORT,'Conflicting session label'); END");
  const put = db.prepare('INSERT INTO messages (' + fields + ',local) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING');
  const { setting, recentThread, close } = contextQueries(db);
  const set = (key, value) => db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key, value);
  function replaceSetting(key, expected, value, excludeKey = null) {
    // A desktop folder and a live peer must not enroll concurrently. Check
    // both conditions in the same SQLite write, including first-time setup.
    const available = "NOT EXISTS (SELECT 1 FROM settings WHERE name=? AND value<>'null')";
    const result = expected === undefined
      ? db.prepare('INSERT OR IGNORE INTO settings SELECT ?,? WHERE ' + available).run(key,value,excludeKey)
      : db.prepare('UPDATE settings SET value=? WHERE name=? AND value=? AND ' + available).run(value,key,expected,excludeKey);
    return result.changes === 1;
  }
  db.prepare("INSERT OR IGNORE INTO settings VALUES('device',?)").run('Device-' + randomUUID().slice(0, 6));
  const archive = archiveControls(db, setting, set);
  const exists = db.prepare('SELECT 1 FROM messages WHERE id=:id UNION ALL SELECT 1 FROM erasures WHERE messageId=:id');

  function insert(m, local = false) {
    if (!local && m?.type === 'erase') return archive.receiveErasure(m);
    if (!m || typeof m.id !== 'string' || typeof m.sessionId !== 'string' || !hex.test(m.id) || !hex.test(m.sessionId) || !sources.includes(m.source) ||
        !label(m.device) || !label(m.project) || !['user','assistant'].includes(m.role) ||
        typeof m.text !== 'string' || !m.text.trim() || m.text.includes('\0') ||
        !Number.isFinite(Date.parse(m.at)) || new Date(m.at).toISOString() !== m.at ||
        !Number.isSafeInteger(m.position) || m.position < 0 || Buffer.byteLength(JSON.stringify(m)) > 4 * 1024 * 1024) {
      throw new Error('Invalid or oversized message. Check labels, timestamps and the 4 MiB event limit.');
    }
    return put.run(...fields.split(',').map(k => m[k]), Number(local)).changes === 1;
  }

  function add(rows, options) {
    const baseTime = Date.now(), device = setting('device');
    db.exec('BEGIN IMMEDIATE');
    try {
      let count = 0;
      for (const [position, row] of rows.entries()) {
        const event = eventFor(row, { baseTime, position, device, ...options });
        // A previous poll may already have captured the visible Codex legacy
        // event before its corresponding item (with a different ID) arrived.
        if (event.source === 'codex' && row.legacyNativeId &&
            exists.get({ ':id': digest(event.sessionId, event.role, row.legacyNativeId, event.text) })) continue;
        if (insert(event, true)) count++;
      }
      db.exec('COMMIT');
      return count;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function status() {
    const values = column => db.prepare('SELECT DISTINCT ' + column + ' AS name FROM messages ORDER BY name').all().map(r => r.name);
    return {
      demo: path === ':memory:', devices: values('device'), projects: values('project'), sources: values('source'),
      ...db.prepare('SELECT count(*) messages,count(distinct sessionId) sessions FROM messages').get(),
      lastSync: setting('lastSync') ?? null, device: setting('device'),
      sync: archive.syncStatus(), retentionDays: archive.retentionDays()
    };
  }

  // Thread searches still apply every filter to each contributing message.
  // Only the final title, size and chronological offset use the full thread.
  function sessions({ q = '', match = 'message', source, project, device, limit = 50, offset = 0, id } = {}) {
    if (!['message','thread'].includes(match)) throw new Error('Invalid search mode');
    if (typeof q !== 'string' || q.length > 512 || q.includes('\0')) throw new Error('Invalid query');
    const terms = [...new Set(q.trim().split(/\s+/).filter(Boolean))];
    if (terms.length > 24) throw new Error('Maximum 24 search terms');
    const across = match === 'thread' && terms.length > 1;
    const filters = [];
    const args = {
      ':take': Math.min(200, Math.max(1, Number.parseInt(limit) || 50)),
      ':skip': Math.max(0, Number.parseInt(offset) || 0),
    };
    for (const [column, value] of Object.entries({ source, project, device, sessionId: id })) {
      if (value) {
        filters.push(column + '=:' + column);
        args[':' + column] = value;
      }
    }
    // A writer on a build without FTS5 may have added rows since we opened.
    const useIndex = indexed && terms.length > 0 && !setting('searchPending');
    const tests = terms.map((term, i) => {
      const param = ':q' + i;
      if (useIndex && [...term].length >= 3) {
        args[param] = '"' + term.replaceAll('"','""') + '"';
        return 'rowid IN (SELECT rowid FROM search WHERE search MATCH ' + param + ')';
      }
      args[param] = term;
      return 'instr(lower(text),lower(' + param + '))>0';
    });

    // Count distinct terms per thread, never the number of matching messages.
    // Separate FTS probes also allow a mix of indexed and short CJK terms.
    const conditions = [...filters];
    if (tests.length) conditions.push('(' + tests.join(across ? ' OR ' : ' AND ') + ')');
    let hits;
    if (across) {
      const candidates = tests.map((test, i) =>
        'SELECT sessionId,at,' + i + ' AS term FROM messages WHERE ' + [...filters, test].join(' AND ')
      ).join(' UNION ALL ');
      hits = 'SELECT sessionId,max(at) latest FROM (' + candidates + ') GROUP BY sessionId HAVING count(DISTINCT term)=' + terms.length;
    } else {
      const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
      hits = 'SELECT sessionId,max(at) latest FROM messages' + where + ' GROUP BY sessionId';
    }

    // Multiple turns can share a timestamp, especially Markdown imports.
    // Resolve ties in the same order as conversation(), on the requested page only.
    const sql = `WITH hits AS MATERIALIZED (${hits}),
      page AS (SELECT * FROM hits ORDER BY latest DESC,sessionId LIMIT :take OFFSET :skip)
      SELECT totals.total,p.sessionId id,h.source,h.project,h.device,h.rowid rid,h.id matchId,
        (SELECT max(at) FROM messages WHERE sessionId=p.sessionId) updatedAt,
        (SELECT count(*) FROM messages WHERE sessionId=p.sessionId) count,
        (SELECT count(*) FROM messages WHERE sessionId=p.sessionId AND (at,position,id)<(h.at,h.position,h.id)) matchOffset,
        (SELECT substr(text,1,120) FROM messages WHERE sessionId=p.sessionId ORDER BY role DESC,${order} LIMIT 1) title
      FROM (SELECT count(*) total FROM hits) totals LEFT JOIN page p ON true
      LEFT JOIN messages h ON h.rowid=(
        SELECT rowid FROM messages WHERE sessionId=p.sessionId AND at=p.latest
        ${conditions.length ? 'AND ' + conditions.join(' AND ') : ''}
        ORDER BY position DESC,id DESC LIMIT 1)
      ORDER BY p.latest DESC,p.sessionId`;
    const rows = db.prepare(sql).all(args);
    const total = rows[0].total;
    if (!rows[0].id) return { total, sessions: [] };

    // Load one matching message at a time, never a page of multi-MiB bodies.
    const body = db.prepare('SELECT ' + (terms.length ? 'text' : 'substr(text,1,240)') + ' AS text FROM messages WHERE rowid=? AND id=? AND project=?');
    const sessions = [];
    for (const { rid, matchId, matchOffset, total, ...row } of rows) {
      const original = body.get(rid, matchId, row.project);
      if (!original) continue; // Deleted by a concurrent sync.
      const { start, snippet } = excerpt(original.text, terms);
      sessions.push({
        ...row, title: row.title.replace(/\s+/g, ' ').trim(), snippet,
        ...(terms.length ? { matchId, matchOffset, matchTextOffset: start } : {}),
      });
    }
    return { total, sessions };
  }

  function conversation(id, { project, limit = -1, offset = 0 } = {}) {
    if (!hex.test(id)) return null;
    const session = sessions({ id, project }).sessions[0];
    if (!session) return null;
    const messages = db.prepare(`SELECT id,role,device,text,at,
      CASE WHEN local=0 THEN 'received' WHEN confirmed.id IS NULL THEN 'pending' ELSE 'uploaded' END syncState
      FROM messages LEFT JOIN confirmed USING(id) WHERE sessionId=? AND project=? ORDER BY ` + order +
      ' LIMIT ? OFFSET ?').all(id, session.project, limit, offset);
    return { session, messages };
  }

  const lastReceived = db.prepare('SELECT id,sessionId,device,project FROM messages WHERE local=0 ORDER BY rowid DESC LIMIT 1');
  function latestReceived() {
    const row = lastReceived.get();
    return row ? { ...row } : null;
  }

  const byId = db.prepare('SELECT ' + fields + ' FROM messages WHERE id=? AND local=1');
  const shared = db.prepare('SELECT ' + fields + ' FROM messages WHERE id=?');
  const revision = db.prepare('SELECT total_changes() AS local, data_version AS remote FROM pragma_data_version');
  const marker = db.prepare("SELECT 'erase' type,id,messageId FROM erasures WHERE id=?");
  return {
    insert, add, status, sessions, conversation, latestReceived, recentThread, setting, set, replaceSetting, ...archive,
    // Keep the sync working set small even when the archive contains long code samples.
    outboundIds: () => db.prepare('SELECT id FROM messages WHERE local=1 UNION ALL SELECT id FROM erasures').all(),
    readEvent: id => byId.get(id) ?? marker.get(id),
    // Direct links exchange the entire approved archive, even if some
    // messages originally arrived through a different device.
    directEvent: id => shared.get(id) ?? marker.get(id),
    revision: () => { const { local, remote } = revision.get(); return local + '/' + remote; },
    outbound: () => [...db.prepare('SELECT ' + fields + ' FROM messages WHERE local=1').all(),
      ...db.prepare("SELECT 'erase' type,id,messageId FROM erasures").all()],
    known: () => new Set(db.prepare('SELECT id FROM messages UNION ALL SELECT id FROM erasures').all().map(r => r.id)),
    close
  };
}
