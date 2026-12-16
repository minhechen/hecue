import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { parseTranscript } from './capture.mjs';
import { eventFor, redact } from './store.mjs';

const roots = {
  codex: ['.codex', 'sessions'],
  claude: ['.claude', 'projects'],
  cursor: ['.cursor', 'projects'],
};
const maxFileSize = 16 * 1024 * 1024;
const previewLifetime = 5 * 60 * 1000;
const unsafe = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\\/]/;
const cursorUuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.(jsonl|md)$/i;

function stale(message) {
  throw Object.assign(new Error(message), { code: 'STALE' });
}

export function projectLabel(project) {
  if (typeof project !== 'string' || !project.trim() || project.length > 128 || /[\x00-\x1f]/.test(project)) {
    throw new Error('Provide a valid project label.');
  }
  return project.trim();
}

function directory(path) {
  try { return lstatSync(path).isDirectory(); } catch { return false; }
}

function identity(stat) {
  return [stat.dev, stat.ino, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

// Use the CLI's single-file identity when possible. Cursor exports often have
// no native ID, and unrelated folders can both have a generic "chat.md".
function fallbackId(root, file) {
  const name = basename(file.path);
  if (file.source !== 'cursor' || cursorUuid.test(name)) return name;
  const key = relative(root, file.path).split(sep).join('/');
  return 'setup-' + createHash('sha256').update(key).digest('hex');
}

function candidate(path, source, watch) {
  const info = lstatSync(path, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n || (!watch && !info.size)) return;
  if (info.size > maxFileSize) throw new RangeError('Transcript too large');
  return {
    path, source, key: identity(info), size: Number(info.size), time: Number(info.mtimeMs),
    created: Number(info.birthtimeMs), fileId: [info.dev, info.ino].join(':'),
  };
}

// Only monitor paths selected by a recent discovery pass. readTranscript
// independently verifies the whole path and open file before reading.
export function refreshTranscript(file) {
  const current = candidate(file.path, file.source, true);
  if (current) return { ...file, ...current };
}

// Bound discovery work independently for each tool. Only inspect metadata
// here. Even the first line of a transcript may contain private context.
export function discoverTranscripts(home, source, { watch = false } = {}) {
  if (!Object.hasOwn(roots, source)) throw new Error('Unknown tool');
  const [tool, folder] = roots[source];
  const base = directory(home) ? realpathSync(home) : null;
  const detected = !!base && directory(join(base, tool));
  const root = detected && join(base, tool, folder);
  if (!root || !directory(root)) return { detected, files: [], error: 'unavailable' };
  const found = [];
  let budget = 5000, error = null;
  function visit(folder, depth, transcripts) {
    let entries;
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { error = 'read'; return; }
    // Prefer the newest dated Codex directories when the scan hits its cap.
    entries.sort((a, b) => a.name < b.name ? 1 : a.name > b.name ? -1 : 0);
    for (const entry of entries) {
      if (--budget < 0) { error = 'limit'; return; }
      const { name } = entry;
      if (name.startsWith('.') || unsafe.test(name) || /^(subagents|node_modules)$/i.test(name)) continue;
      const path = join(folder, name);
      if (entry.isDirectory()) {
        if (depth >= 4 || (source === 'claude' && depth >= 1)) continue;
        const inside = transcripts || name === 'agent-transcripts';
        if (source === 'cursor' && depth && !inside) continue;
        if (directory(path)) visit(path, depth + 1, inside);
        continue;
      }
      if (!entry.isFile() || (source === 'claude' && name.startsWith('agent-'))) continue;
      if (source === 'cursor' ? !transcripts || !/\.(jsonl|md)$/.test(name) : !name.endsWith('.jsonl')) continue;
      if (watch && !name.endsWith('.jsonl')) continue;
      try {
        const file = candidate(path, source, watch);
        if (file) found.push(file);
      } catch (err) { error = err instanceof RangeError ? 'limit' : 'read'; }
    }
  }
  visit(root, 0, false);
  found.sort((a, b) => b.time - a.time);
  const files = (watch ? found : found.slice(0, 12)).map(file => ({ ...file, fallback: fallbackId(root, file) }));
  return { detected, files, error };
}

// Never open a caller-supplied path. Recheck ancestors, the open descriptor
// and the discovery snapshot before each bounded read, including import.
export function readTranscript(file) {
  const same = stat => stat.isFile() && identity(stat) === file.key;
  let fd;
  try {
    if (relative(file.path, realpathSync(file.path))) throw new Error();
    fd = openSync(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    if (!same(fstatSync(fd, { bigint: true }))) throw new Error();
    const bytes = Buffer.alloc(file.size);
    for (let pos = 0; pos < file.size;) {
      const n = readSync(fd, bytes, pos, file.size - pos, pos);
      if (!n) throw new Error();
      pos += n;
    }
    if (!same(fstatSync(fd, { bigint: true }))) throw new Error();
    return { hash: createHash('sha256').update(bytes).digest('hex'), text: bytes.toString('utf8'), bytes };
  } catch {
    stale('Transcript changed or unavailable. Refresh and preview again.');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function createSetup(store, { home = homedir() } = {}) {
  const files = new Map();

  function discover() {
    files.clear();
    const sources = Object.keys(roots).map(source => {
      const { detected, files: recent } = discoverTranscripts(home, source);
      return { source, detected, files: recent.map(file => {
        const id = randomUUID();
        files.set(id, file);
        return { id, name: redact(basename(file.path)), modifiedAt: new Date(file.time).toISOString(), size: file.size };
      }) };
    });
    return { sources };
  }

  function preview({ id, project }) {
    const file = files.get(id);
    if (!file) throw new Error('Select a detected transcript.');
    file.review = null;
    project = projectLabel(project);
    const { hash, text } = readTranscript(file);
    const rows = parseTranscript(file.source, text, file.fallback);
    const first = rows.find(row => row.role === 'user') ?? rows[0];
    const sample = first ? eventFor(first, { source: file.source, project }).text
      .replace(/\s+/g, ' ').slice(0, 180).replace(/[\uD800-\uDBFF]$/, '') : '';
    const previewId = randomUUID();
    file.review = { previewId, project, hash, expires: Date.now() + previewLifetime };
    return { previewId, messages: rows.length, sessions: new Set(rows.map(r => r.session)).size, sample };
  }

  function importFile({ id, project, previewId }) {
    const file = files.get(id);
    const review = file?.review;
    if (!review || review.previewId !== previewId) stale('Preview this transcript first.');
    file.review = null;
    project = projectLabel(project);
    if (review.project !== project || Date.now() >= review.expires) stale('Preview this project again.');
    const { hash, text } = readTranscript(file);
    if (hash !== review.hash) stale('Transcript changed. Preview again.');
    const rows = parseTranscript(file.source, text, file.fallback);
    if (!rows.length) return { imported: 0, sessionId: null };
    const options = { source: file.source, project };
    const now = new Date().toISOString();
    const imported = store.add(rows, options);
    const latest = rows.reduce((a, b) => (a.at ?? now) > (b.at ?? now) ? a : b);
    const { sessionId } = eventFor(latest, options);
    return { imported, sessionId: store.sessions({ id: sessionId, project }).total ? sessionId : null };
  }

  return { discover, preview, importFile };
}

// Only launch the local setup page. Always print the URL in the CLI too,
// since a successfully spawned opener can still fail on a headless machine.
export async function openBrowser(url) {
  if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/?(?:#[\w=-]+)?$/.test(url)) return false;
  const [command, ...args] = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
    : [process.platform === 'darwin' ? 'open' : 'xdg-open'];
  return new Promise(resolve => {
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (/^HECUE_/i.test(name)) delete env[name];
    const child = spawn(command, [...args, url], { env, detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', () => resolve(false));
    child.once('spawn', () => { child.unref(); resolve(true); });
  });
}
