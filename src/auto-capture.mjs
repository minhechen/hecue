import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { parseTranscript } from './capture.mjs';
import { discoverTranscripts, projectLabel, readTranscript, refreshTranscript } from './setup.mjs';
import { sources } from './store.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const now = () => new Date().toISOString();
const setting = source => 'autoCapture.' + source;

function tool(source) {
  if (!sources.includes(source)) throw new Error('Expected source codex, claude or cursor');
  return source;
}

function discover(home, source) {
  try { return discoverTranscripts(home, source, { watch: true }); }
  catch { return { files: [], error: 'unavailable' }; }
}

// The initial snapshot is metadata only. A file's old bytes are parsed only
// after it grows, to recover native session IDs, line numbers and Codex pairs.
function baseline(file) {
  return { fileId: file.fileId, size: file.size, key: file.key };
}

function appended(file, previous) {
  const { text, bytes, hash: digest } = readTranscript(file);
  const parse = value => parseTranscript(file.source, value, file.fallback, { watch: true });
  const offset = previous?.size ?? 0;
  if (previous?.hash && hash(bytes.subarray(0, offset)) !== previous.hash) {
    // A rewrite is ambiguous. Start watching at the new end of the file.
    return { cursor: baseline(file), rows: [] };
  }
  let skip = previous?.count;
  if (skip === undefined && offset) {
    // If opt-in cut through a record, treat that entire record as preexisting.
    const boundary = bytes.indexOf(10, offset - 1);
    if (boundary < 0) return { cursor: baseline(file), rows: [] };
    skip = parse(bytes.toString('utf8', 0, boundary)).length;
  }
  const rows = parse(text);
  return {
    cursor: { ...baseline(file), hash: digest, count: rows.length },
    rows: rows.slice(skip ?? 0),
  };
}

// State stays in this local archive. Never expose filenames, filesystem
// signatures, message contents or exception details through the status API.
export function createAutoCapture(store, { home = homedir(), live = true } = {}) {
  const active = new Map();
  const load = key => JSON.parse(store.setting(key) || 'null');
  const save = (key, value) => store.set(key, JSON.stringify(value));
  let closed = false;

  function status() {
    const rules = [];
    for (const source of sources) {
      const key = setting(source);
      const rule = load(key);
      if (!rule) continue;
      const stats = load(key + '.stats');
      const local = active.get(source);
      rules.push({
        source, project: rule.project, enabledAt: rule.enabledAt,
        lastScan: local?.id === rule.id && local.lastScan > stats?.lastScan ? local.lastScan : stats?.lastScan ?? null,
        lastCapture: stats?.lastCapture ?? null,
        captured: stats?.captured ?? 0, error: stats?.error ?? null,
      });
    }
    return { rules };
  }

  function enable({ source, project }) {
    const key = setting(tool(source));
    project = projectLabel(project);
    if (load(key)?.project === project) return status();
    const rule = { id: randomUUID(), project, enabledAt: now() };
    const { files, error } = discover(home, source);
    const cursors = Object.fromEntries(files.map(file => [hash(file.path), baseline(file)]));
    // Publish the new preference last. A scanner can never restore a rule
    // disabled in another window by writing its own progress.
    save(key + '.cursors', { id: rule.id, cursors });
    save(key + '.stats', { lastScan: now(), lastCapture: null, captured: 0, error });
    save(key, rule);
    active.delete(source);
    return status();
  }

  function disable({ source }) {
    const key = setting(tool(source));
    save(key, null);
    save(key + '.cursors', null);
    save(key + '.stats', null);
    active.delete(source);
    return status();
  }

  function check(source, full) {
    const key = setting(source);
    const rule = load(key);
    if (!rule) return active.delete(source);
    let state = active.get(source);
    let files = [], error, changed = false;
    const stats = load(key + '.stats');
    if (!stats) return;
    if (full || state?.id !== rule.id || Date.now() >= state.next) {
      const result = discover(home, source);
      files = result.files;
      error = result.error;
      const stored = load(key + '.cursors');
      // A label change in another process can interrupt a scan. Without
      // a matching baseline, defer to the instance changing the preference.
      if (stored?.id !== rule.id) return;
      const { cursors } = stored;
      state = {
        id: rule.id, cursors, hot: files.slice(0, 12),
        next: Date.now() + (files.length <= 12 ? 4000 : 15000),
      };
      active.set(source, state);
      if (!error || Object.keys(cursors).length + files.length > 5000) {
        const present = new Set(files.map(file => hash(file.path)));
        for (const id of Object.keys(cursors)) {
          if (!present.has(id)) {
            delete cursors[id];
            changed = true;
          }
        }
      }
    } else {
      error = stats.error;
      for (const file of state.hot) {
        try {
          const current = refreshTranscript(file);
          if (current && current.key !== state.cursors[hash(file.path)]?.key) files.push(current);
        } catch { state.next = 0; }
      }
      if (!files.length) return;
    }

    // Bound catch-up work independently for each enabled tool. Defer the
    // rest to a later pass, keeping their old cursors intact.
    const { cursors } = state;
    let bytes = 0, reads = 0, captured = 0, remaining = 1000;
    const since = Date.parse(rule.enabledAt);
    for (const file of files) {
      const id = hash(file.path);
      const previous = cursors[id];
      if (previous?.key === file.key && !previous.pending) continue;
      const old = !previous && (file.time < since || (file.created > 0 && file.created < since));
      if (old || !file.size || (previous && (file.fileId !== previous.fileId || file.size < previous.size))) {
        cursors[id] = baseline(file);
        changed = true;
        continue;
      }
      if (!remaining || ++reads > 32 || (bytes += file.size) > 32 * 1024 * 1024) {
        state.next = 0;
        break;
      }
      try {
        const { rows, cursor } = appended(file, previous);
        if (load(key)?.id !== rule.id) return;
        if (rows.length > remaining) {
          cursor.count -= rows.length - remaining;
          cursor.pending = true;
          rows.length = remaining;
          state.next = 0;
        }
        remaining -= rows.length;
        if (rows.length) captured += store.add(rows, { source, project: rule.project });
        cursors[id] = cursor;
        changed = true;
      } catch { error = 'read'; }
    }
    // Do not advance the archive revision or trigger device sync on idle ticks.
    state.lastScan = now();
    if (!changed && stats.error === error) return;
    if (load(key)?.id !== rule.id) return;
    stats.lastScan = state.lastScan;
    if (captured) stats.lastCapture = stats.lastScan;
    stats.captured += captured;
    stats.error = error;
    if (changed) save(key + '.cursors', { id: rule.id, cursors });
    save(key + '.stats', stats);
  }

  function scan() {
    if (!closed) for (const source of sources) check(source, true);
    return status();
  }

  // Only recheck recent candidates between bounded directory scans. Keep
  // this loop out of CLI-only processes and never hold the event loop open.
  const timer = live && setInterval(() => {
    for (const source of sources) {
      try { check(source, false); } catch { active.delete(source); }
    }
  }, 1500).unref();

  function close() {
    closed = true;
    clearInterval(timer);
    active.clear();
  }
  return { status, enable, disable, scan, close };
}
