import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

// Optional synthetic experiment. No planner imports it and suggestions are never evidence.
type Scope = { projectId: string; version: string; category: string };
export type LessonGrant = Scope & {
  grantId: string;
  source: "synthetic-observation";
  observationId: string;
  sourceRevision: number;
  expiresAtMs: number;
  allowReuse: true;
};
export type Lesson = {
  failure: string;
  repair: string;
  measuredEffect: string;
  appliesWhen: string;
  counterexample: string;
};

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function validId(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value);
}

// Each grant covers one lesson and one retained synthetic observation revision.
// Only exportBackup() snapshots may be restored. Restoring the authority database
// itself from an older copy would discard revocations and is outside this experiment.
export function openLessonRehearsal(
  path: string, scope: Scope, permission?: LessonGrant, now: () => number = Date.now,
) {
  if (!permission) return undefined;
  const { projectId, version, category, grantId, observationId, sourceRevision, expiresAtMs } = permission;
  if (permission.allowReuse !== true || permission.source !== "synthetic-observation"
    || ![projectId, version, category, grantId, observationId].every(validId)
    || !Number.isSafeInteger(sourceRevision) || sourceRevision < 1
    || !Number.isSafeInteger(expiresAtMs) || expiresAtMs <= 0
    || projectId !== scope.projectId || version !== scope.version || category !== scope.category) {
    throw new Error("Invalid lesson grant or scope");
  }

  const grant: LessonGrant = {
    projectId, version, category, grantId, observationId, sourceRevision, expiresAtMs,
    allowReuse: true, source: "synthetic-observation",
  };
  const id = hash(JSON.stringify([projectId, grantId]));
  const identity = hash(JSON.stringify([id, version, category, observationId, sourceRevision, expiresAtMs]));
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS authority (
      id TEXT PRIMARY KEY, identity TEXT NOT NULL, digest TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS lessons (id TEXT PRIMARY KEY, payload TEXT NOT NULL) STRICT;
  `);

  function active() {
    const time = now();
    return Number.isSafeInteger(time) && time >= 0 && time < expiresAtMs;
  }

  function transaction<T>(work: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function exportBackup() {
    if (!active()) return undefined;
    const row = db.prepare(`
      SELECT digest, payload FROM authority JOIN lessons USING (id)
      WHERE id = ? AND identity = ? AND digest IS NOT NULL
    `).get(id, identity);
    if (typeof row?.payload !== "string" || hash(row.payload) !== row.digest) return undefined;
    return row.payload;
  }

  function inspect(): { lesson: Lesson; grant: LessonGrant } | undefined {
    const payload = exportBackup();
    return payload ? JSON.parse(payload) : undefined;
  }

  function save(lesson: Lesson, correction: boolean) {
    const { failure, repair, measuredEffect, appliesWhen, counterexample } = lesson;
    const fields = { failure, repair, measuredEffect, appliesWhen, counterexample };
    if (Object.values(fields).some(v => typeof v !== "string" || !v.trim() || v.length > 512)) {
      throw new Error("Incomplete or oversized lesson");
    }
    const payload = JSON.stringify({ grant, lesson: fields });
    transaction(() => {
      if (!active()) throw new Error("Inactive permission");
      const digest = hash(payload);
      const result = correction
        ? db.prepare("UPDATE authority SET digest = ? WHERE id = ? AND identity = ? AND digest IS NOT NULL")
          .run(digest, id, identity)
        : db.prepare("INSERT OR IGNORE INTO authority VALUES (?, ?, ?)").run(id, identity, digest);
      if (!result.changes) throw new Error("Grant does not permit this change");
      db.prepare("INSERT OR REPLACE INTO lessons VALUES (?, ?)").run(id, payload);
    });
  }

  return {
    inspect,
    exportBackup,
    record: (lesson: Lesson) => save(lesson, false),
    correct: (lesson: Lesson) => save(lesson, true),
    // Generate from an eligible source on every lookup. No derived index survives a correction.
    suggest() {
      const item = inspect();
      if (!item) return undefined;
      const { repair, appliesWhen, counterexample } = item.lesson;
      return { repair, appliesWhen, counterexample, observationId, sourceRevision };
    },
    restore(payload: string) {
      return transaction(() => {
        if (!active() || typeof payload !== "string") return false;
        const row = db.prepare("SELECT digest FROM authority WHERE id = ? AND identity = ?").get(id, identity);
        if (row?.digest !== hash(payload)) return false;
        db.prepare("INSERT OR REPLACE INTO lessons VALUES (?, ?)").run(id, payload);
        return true;
      });
    },
    revoke() {
      transaction(() => {
        const result = db.prepare(`
          INSERT INTO authority VALUES (?, ?, NULL)
          ON CONFLICT (id) DO UPDATE SET digest = NULL WHERE identity = excluded.identity
        `).run(id, identity);
        if (!result.changes) throw new Error("Grant identity mismatch");
        db.prepare("DELETE FROM lessons WHERE id = ?").run(id);
      });
    },
    close: () => db.close(),
  };
}
