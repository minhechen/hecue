import { createHash, randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Scope = { projectId: string; rootDigest: string; version: string; category: string };
export type Risk = "boundary" | "failure" | "persistence" | "recovery";
export type Lesson = { failure: string; repair: string; appliesWhen: string; counterexample: string; risk: Risk };
export type Source = {
  taskId: string; revision: number; criterionId: string; observationId: string; buildId: string; receiptDigest: string;
};
export type Entry = {
  id: string; scope: Scope; source: Source; lesson: Lesson; expiresAt: number; generation: number;
};
type VerifySource = (entry: Entry) => Promise<void> | void;

const name = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const digest = /^[a-f0-9]{64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function fields(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      !keys.every(key => Object.hasOwn(value, key))) throw new Error("Invalid memory fields");
}

function text(value: unknown, pattern?: RegExp) {
  if (typeof value !== "string" || !value.trim() || value.length > 512 || !value.isWellFormed() ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || (pattern && !pattern.test(value))) {
    throw new Error("Invalid memory text or identifier");
  }
  return value;
}

function positive(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new Error("Invalid memory number");
  return value;
}

function parseScope(s: unknown): Scope {
  fields(s, ["projectId", "rootDigest", "version", "category"]);
  return { projectId: text(s.projectId, name), rootDigest: text(s.rootDigest, digest),
    version: text(s.version, name), category: text(s.category, name) };
}

// Rebuild in a fixed order so backup serialization order cannot affect a grant.
function parseEntry(value: unknown): Entry {
  fields(value, ["id", "scope", "source", "lesson", "expiresAt", "generation"]);
  const { source, lesson } = value;
  fields(source, ["taskId", "revision", "criterionId", "observationId", "buildId", "receiptDigest"]);
  fields(lesson, ["failure", "repair", "appliesWhen", "counterexample", "risk"]);
  const risk = lesson.risk;
  if (risk !== "boundary" && risk !== "failure" && risk !== "persistence" && risk !== "recovery") {
    throw new Error("Invalid lesson risk");
  }
  return {
    id: text(value.id, uuid), scope: parseScope(value.scope),
    source: { taskId: text(source.taskId, name), revision: positive(source.revision),
      criterionId: text(source.criterionId, name), observationId: text(source.observationId, name),
      buildId: text(source.buildId, digest), receiptDigest: text(source.receiptDigest, digest) },
    lesson: { failure: text(lesson.failure), repair: text(lesson.repair), appliesWhen: text(lesson.appliesWhen),
      counterexample: text(lesson.counterexample), risk },
    expiresAt: positive(value.expiresAt), generation: positive(value.generation),
  };
}

function privatePath(path: string, directory = false, info = lstatSync(path)) {
  if ((directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
      (info.mode & 0o077) || info.uid !== process.getuid?.()) throw new Error("Unsafe project memory path");
  return info;
}

function verifySidecar(path: string) {
  // A concurrent SQLite commit unlinks rollback journals. On macOS, lstat
  // can return that detached inode with zero links. Check the path again
  // without relaxing the owner, mode or single-link rule for any live file.
  for (let attempt = 0; ; attempt++) {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return;
    if (info.isFile() && info.nlink === 0 && attempt < 2) continue;
    privatePath(path, false, info);
    return;
  }
}

function prepareFiles(home: string) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (!lstatSync(home).isDirectory()) throw new Error("Invalid memory home");
  const dir = join(realpathSync(home), ".memory");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  privatePath(dir, true);
  const authority = join(dir, "authority.sqlite");
  const lessons = join(dir, "lessons.sqlite");
  const originals = [authority, lessons].map(file => {
    try { closeSync(openSync(file, "wx", 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    return { file, original: privatePath(file) };
  });
  function verify() {
    privatePath(dir, true);
    for (const { file, original } of originals) {
      const current = privatePath(file);
      if (current.dev !== original.dev || current.ino !== original.ino) throw new Error("Memory store changed");
      for (const suffix of ["-journal", "-shm", "-wal"]) verifySidecar(file + suffix);
    }
  }
  verify();
  return { authority, lessons, verify };
}

export function openMemory(home: string, now: () => number = Date.now) {
  const files = prepareFiles(home);
  const db = new DatabaseSync(files.authority, { timeout: 5000, allowExtension: false });
  try {
    db.prepare("ATTACH DATABASE ? AS content").run(files.lessons);
    // Rollback journals allow a single atomic commit across both files. The
    // authority retains only hashes and expiry, and stays outside all exports.
    db.exec(`
      PRAGMA trusted_schema = OFF;
      PRAGMA main.journal_mode = DELETE;
      PRAGMA content.journal_mode = DELETE;
      PRAGMA main.synchronous = FULL;
      PRAGMA content.synchronous = FULL;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS authority (
        id TEXT PRIMARY KEY, scope TEXT NOT NULL, digest TEXT NOT NULL,
        expires INTEGER NOT NULL, binding TEXT NOT NULL UNIQUE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS scope_expiry ON authority(scope, expires);
      CREATE TABLE IF NOT EXISTS content.lessons (id TEXT PRIMARY KEY, payload TEXT NOT NULL) STRICT;
    `);
  } catch (error) {
    db.close();
    throw error;
  }

  function clock() {
    const at = now();
    if (!Number.isSafeInteger(at) || at < 0) throw new Error("Invalid memory clock");
    return at;
  }

  function rollback(error: unknown): never {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }

  function commit<T>(result: T) {
    db.exec("COMMIT");
    return result;
  }

  function transaction<T>(work: (at: number) => Promise<T>): Promise<T>;
  function transaction<T>(work: (at: number) => T): T;
  function transaction<T>(work: (at: number) => T | Promise<T>): T | Promise<T> {
    files.verify();
    db.exec("BEGIN IMMEDIATE");
    try {
      const at = clock();
      const expired = db.prepare("DELETE FROM authority WHERE expires <= ? RETURNING id").all(at);
      for (const row of expired) db.prepare("DELETE FROM content.lessons WHERE id = ?").run(row.id!);
      const result = work(at);
      return result instanceof Promise ? result.then(commit).catch(rollback) : commit(result);
    } catch (error) {
      return rollback(error);
    }
  }

  function write(entry: Entry) {
    db.prepare("INSERT OR REPLACE INTO content.lessons VALUES (?, ?)").run(entry.id, JSON.stringify(entry));
    return entry;
  }

  function read(id: string, at: number) {
    const row = db.prepare(`
      SELECT a.digest, a.scope, a.expires, l.payload FROM authority a JOIN content.lessons l USING(id)
      WHERE a.id = ? AND a.expires > ?
    `).get(text(id, uuid), at);
    if (!row || typeof row.payload !== "string" || row.payload.length > 16384) return undefined;
    try {
      const entry = parseEntry(JSON.parse(row.payload));
      if (entry.id === id && entry.expiresAt === row.expires && hash(entry.scope) === row.scope && hash(entry) === row.digest) {
        return entry;
      }
    } catch { /* Invalid local data cannot supply a lesson. */ }
    return undefined;
  }

  function required(id: string, at: number, expectedGeneration?: number) {
    const entry = read(id, at);
    if (!entry) throw new Error("Missing or inactive lesson grant");
    if (expectedGeneration !== undefined && entry.generation !== expectedGeneration) {
      throw new Error("Lesson changed during source verification");
    }
    return entry;
  }

  function authorizedBackup(backup: unknown, at: number) {
    const entry = parseEntry(backup);
    const active = db.prepare("SELECT id FROM authority WHERE id = ? AND digest = ? AND scope = ? AND expires = ? AND expires > ?")
      .get(entry.id, hash(entry), hash(entry.scope), entry.expiresAt, at);
    if (!active) throw new Error("Backup lacks a matching current lesson grant");
    return entry;
  }

  function restore(backup: unknown): Entry;
  function restore(backup: unknown, verifySource: VerifySource): Promise<Entry>;
  function restore(backup: unknown, verifySource?: VerifySource) {
    if (!verifySource) return transaction(at => write(authorizedBackup(backup, at)));
    // Keep the grant locked while the independent journal reader checks the
    // observation. Do not let the verifier modify the authenticated payload.
    return transaction(async at => {
      const entry = authorizedBackup(backup, at);
      await verifySource(structuredClone(entry));
      files.verify();
      if (entry.expiresAt <= clock()) throw new Error("Lesson expired during source verification");
      return write(entry);
    });
  }

  return {
    record(scope: Scope, source: Source, lesson: Lesson, expiresAt: number) {
      return transaction(at => {
        const entry = parseEntry({ id: randomUUID(), scope, source, lesson, expiresAt, generation: 1 });
        if (entry.expiresAt <= at) throw new Error("Lesson expiry must be in the future");
        const { taskId, revision, criterionId } = entry.source;
        const binding = hash([entry.scope, taskId, revision, criterionId]);
        const result = db.prepare("INSERT INTO authority VALUES (?, ?, ?, ?, ?) ON CONFLICT(binding) DO NOTHING")
          .run(entry.id, hash(entry.scope), hash(entry), entry.expiresAt, binding);
        if (!result.changes) throw new Error("The observation already has an active lesson grant");
        return write(entry);
      });
    },
    inspect: (id: string) => transaction(at => read(id, at)),
    list(scope: Scope) {
      const key = hash(parseScope(scope));
      return transaction(at => {
        const rows = db.prepare("SELECT id FROM authority WHERE scope = ? AND expires > ? ORDER BY id").all(key, at);
        return rows.flatMap(row => read(String(row.id), at) ?? []);
      });
    },
    correct(id: string, lesson: Lesson, expectedGeneration?: number) {
      return transaction(at => {
        const old = required(id, at, expectedGeneration);
        const entry = parseEntry({ ...old, lesson, generation: old.generation + 1 });
        db.prepare("UPDATE authority SET digest = ? WHERE id = ?").run(hash(entry), id);
        return write(entry);
      });
    },
    revoke(id: string) {
      transaction(() => {
        db.prepare("DELETE FROM authority WHERE id = ?").run(text(id, uuid));
        db.prepare("DELETE FROM content.lessons WHERE id = ?").run(id);
      });
    },
    exportBackup: (id: string, expectedGeneration?: number) => transaction(at => required(id, at, expectedGeneration)),
    restore,
    close() { if (db.isOpen) db.close(); },
  };
}
