import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { memoryCommand } from "../tools/memory/service.ts";
import { openMemory, type Lesson } from "../tools/memory/store.ts";

const scope = { projectId: "library", rootDigest: "a".repeat(64), version: "v1.2.0", category: "storage" };
const source = { taskId: "run-1", criterionId: "additional-1", revision: 2, observationId: "run-1.additional-1",
  buildId: "b".repeat(64), receiptDigest: "c".repeat(64) };
const lesson: Lesson = { failure: "A saved title disappeared.", repair: "Reopen the active database.",
  appliesWhen: "Storage is durable.", counterexample: "Temporary previews expire.", risk: "persistence" };
const changed: Lesson = { ...lesson, repair: "Use the persistent table.", risk: "recovery" };

function setup(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hecue-memory-"));
  const directory = join(home, ".memory");
  let time = 50;
  const handles: ReturnType<typeof openMemory>[] = [];
  t.after(() => {
    for (const session of handles) session.close();
    rmSync(home, { recursive: true, force: true });
  });
  function open() {
    const session = openMemory(home, () => time);
    handles.push(session);
    return session;
  }
  return { home, directory, open, setTime: (at: number) => { time = at; } };
}

test("lookup is scoped by checkout, project, version and category and cannot be changed through returned data", t => {
  const { open, directory } = setup(t);
  const session = open();
  const entry = session.record(scope, source, lesson, 100);
  assert.equal(entry.generation, 1);
  assert.deepEqual(session.list(scope), [entry]);
  assert.deepEqual(session.inspect(entry.id), entry);
  for (const patch of [{ rootDigest: "d".repeat(64) }, { projectId: "other" }, { category: "other" }, { version: "2" }]) {
    assert.deepEqual(session.list({ ...scope, ...patch }), []);
  }
  entry.lesson.repair = "Modified by a caller";
  assert.deepEqual(session.inspect(entry.id)?.lesson, lesson);
  assert.equal(statSync(directory).mode & 0o077, 0);
  for (const file of ["authority.sqlite", "lessons.sqlite"]) {
    assert.equal(statSync(join(directory, file)).mode & 0o077, 0);
  }
  assert.ok(!readFileSync(join(directory, "authority.sqlite")).includes(lesson.repair));
});

test("old backups, disconnected authority, altered entries and stale sessions cannot bypass correction or revocation", t => {
  const { open, directory, home } = setup(t);
  const owner = open();
  const entry = owner.record(scope, source, lesson, 100);
  const old = owner.exportBackup(entry.id);
  const stale = open();
  const current = owner.correct(entry.id, changed);
  assert.equal(current.generation, 2);
  assert.throws(() => stale.correct(entry.id, lesson, old.generation), /changed/);
  assert.throws(() => stale.exportBackup(entry.id, old.generation), /changed/);
  assert.deepEqual(stale.exportBackup(entry.id, current.generation), current);
  assert.deepEqual(stale.inspect(entry.id), current);
  assert.throws(() => stale.restore(old));
  const snapshot = owner.exportBackup(entry.id);
  for (const patch of [
    { source: { ...source, revision: 3 } }, { source: { ...source, receiptDigest: "f".repeat(64) } },
    { scope: { ...scope, category: "other" } }, { lesson }, { generation: 3 }, { expiresAt: 250 },
    { other: "extra" }, { lesson: { ...changed, extra: true } },
  ]) assert.throws(() => stale.restore({ ...snapshot, ...patch }));
  const disconnected = openMemory(join(home, "other"), () => 50);
  try { assert.throws(() => disconnected.restore(snapshot)); }
  finally { disconnected.close(); }
  const path = join(directory, "lessons.sqlite");
  const raw = new DatabaseSync(path);
  try {
    raw.exec("DELETE FROM lessons");
    assert.equal(owner.inspect(entry.id), undefined);
    assert.deepEqual(stale.restore(JSON.parse(JSON.stringify(snapshot))), current);
    assert.deepEqual(owner.inspect(entry.id), current);
  } finally { raw.close(); }
  copyFileSync(path, join(home, "prior.sqlite"));
  owner.revoke(entry.id);
  assert.equal(stale.inspect(entry.id), undefined);
  assert.deepEqual(stale.list(scope), []);
  assert.throws(() => stale.correct(entry.id, lesson));
  assert.throws(() => stale.exportBackup(entry.id));
  assert.throws(() => stale.restore(snapshot));
  owner.close();
  stale.close();
  assert.ok(!readFileSync(path).includes(changed.repair));
  const fresh = open();
  assert.throws(() => fresh.restore(old));
  assert.throws(() => fresh.restore(snapshot));
  fresh.close();
  copyFileSync(join(home, "prior.sqlite"), path);
  const recovered = open();
  assert.equal(recovered.inspect(entry.id), undefined);
  assert.deepEqual(recovered.list(scope), []);
  assert.throws(() => recovered.restore(snapshot));
});

test("restore holds the grant until source verification completes and rolls back rejected evidence", async t => {
  const { open, directory, setTime } = setup(t);
  const session = open();
  const entry = session.record(scope, source, lesson, 100);
  const backup = session.exportBackup(entry.id);
  const raw = new DatabaseSync(join(directory, "lessons.sqlite"), { timeout: 0 });
  try {
    raw.exec("DELETE FROM lessons");
    let checked = false;
    await assert.rejects(session.restore({ ...backup, lesson: changed }, async () => {
      checked = true;
    }), /grant/);
    assert.equal(checked, false);
    await assert.rejects(session.restore(backup, async candidate => {
      assert.deepEqual(candidate, entry);
      await new Promise(resolve => setImmediate(resolve));
      assert.throws(() => raw.exec("BEGIN IMMEDIATE"), /locked/);
      throw new Error("Missing evidence");
    }), /Missing evidence/);
    assert.equal(raw.prepare("SELECT * FROM lessons").get(), undefined);
    session.close();
    const fresh = open();
    assert.equal(fresh.inspect(entry.id), undefined);
    assert.deepEqual(await fresh.restore(backup, async candidate => {
      candidate.lesson.repair = "Changed during verification";
    }), entry);
    assert.deepEqual(fresh.inspect(entry.id), entry);
    raw.exec("DELETE FROM lessons");
    await assert.rejects(fresh.restore(backup, async () => setTime(100)), /expired/);
    assert.equal(raw.prepare("SELECT * FROM lessons").get(), undefined);
  } finally { raw.close(); }
});

test("memory restore cannot repopulate a deleted payload when its original task is unavailable", async t => {
  const { open, home, directory } = setup(t);
  const session = open();
  const entry = session.record(scope, source, lesson, Date.now() + 60_000);
  const file = join(home, "backup.json");
  writeFileSync(file, JSON.stringify(session.exportBackup(entry.id)));
  session.close();
  const raw = new DatabaseSync(join(directory, "lessons.sqlite"));
  try { raw.exec("DELETE FROM lessons"); } finally { raw.close(); }
  const linked = join(home, "linked.json");
  symlinkSync(file, linked);
  await assert.rejects(memoryCommand(home, ["restore", linked]), /ELOOP/);
  rmSync(linked);
  linkSync(file, linked);
  await assert.rejects(memoryCommand(home, ["restore", file]), /local JSON/);
  rmSync(linked);
  await assert.rejects(memoryCommand(home, ["restore", file]), /ENOENT|Invalid memory task/);
  assert.equal(open().inspect(entry.id), undefined);
});

test("the command rejects calendar overflow instead of extending memory consent", async t => {
  const { home } = setup(t);
  await assert.rejects(memoryCommand(home, ["record", "task", "check", "lesson.json", "2099-02-30T12:00:00Z", "--consent"]),
    /future UTC/);
});

test("expiry applies to lookup, correction, export and restore, including after reopening", t => {
  const { open, setTime } = setup(t);
  const session = open();
  const backup = session.record(scope, source, lesson, 51);
  setTime(51);
  assert.equal(session.inspect(backup.id), undefined);
  assert.deepEqual(session.list(scope), []);
  assert.throws(() => session.record(scope, source, lesson, 51));
  assert.throws(() => session.exportBackup(backup.id));
  assert.throws(() => session.restore(backup));
  assert.throws(() => session.correct(backup.id, changed));
  session.close();
  const fresh = open();
  assert.throws(() => fresh.restore(backup));
  fresh.revoke(backup.id);
});

test("concurrent sessions cannot create duplicate grants for the same project observation", t => {
  const { open, setTime } = setup(t);
  const first = open();
  const second = open();
  const live = first.record(scope, source, lesson, 60);
  assert.throws(() => second.record(scope, source, changed, 70), /already/);
  assert.throws(() => first.record(scope, { ...source, receiptDigest: "d".repeat(64) }, changed, 80), /already/);
  second.record(scope, { ...source, revision: 3 }, changed, 100);
  second.record(scope, { ...source, criterionId: "another" }, changed, 100);
  assert.equal(first.list(scope).length, 3);
  first.revoke(live.id);
  const replacement = second.record(scope, source, changed, 70);
  assert.notEqual(replacement.id, live.id);
  assert.throws(() => first.restore(live));
  setTime(70);
  const renewed = first.record(scope, source, lesson, 120);
  assert.notEqual(renewed.id, replacement.id);
  assert.throws(() => second.restore(replacement));
  assert.equal(second.list(scope).length, 3);
});

test("independent CLI processes can only enroll the same observation once", async t => {
  const { home } = setup(t);
  const script = `
    import { openMemory } from "./tools/memory/store.ts";
    const [home, scope, source, lesson] = JSON.parse(process.argv[1]);
    const store = openMemory(home, () => 50);
    try {
      console.log(store.record(scope, source, lesson, 100).id);
    } catch (error) {
      if (!error.message.includes("already")) throw error;
      console.log("duplicate");
    } finally { store.close(); }
  `;
  const args = ["--input-type=module", "-e", script, JSON.stringify([home, scope, source, lesson])];
  const runs = await Promise.allSettled(Array.from({ length: 4 }, () => promisify(execFile)(process.execPath, args)));
  const ids = runs.map(result => {
    if (result.status === "rejected") throw result.reason;
    return result.value.stdout.trim();
  });
  const reopened = openMemory(home, () => 50);
  try {
    const entries = reopened.list(scope);
    assert.equal(entries.length, 1);
    assert.deepEqual(ids.filter(id => id !== "duplicate"), [entries[0]!.id]);
  } finally { reopened.close(); }
});

test("invalid memory fields and unsigned data are refused without enrolling any grant", t => {
  const { open } = setup(t);
  const session = open();
  for (const item of [{ ...lesson, failure: " " }, { ...lesson, repair: "x".repeat(513) },
    { ...lesson, appliesWhen: "a\0b" }, { ...lesson, risk: "other" }, { ...lesson, extra: "bad" }]) {
    assert.throws(() => session.record(scope, source, item as Lesson, 100));
  }
  assert.throws(() => session.record({ ...scope, rootDigest: "" }, source, lesson, 100));
  assert.throws(() => session.record(scope, { ...source, revision: 0 }, lesson, 100));
  assert.throws(() => session.record(scope, { ...source, observationId: "../other" }, lesson, 100));
  assert.throws(() => session.record(scope, source, lesson, Infinity));
  for (const backup of [null, {}, "", [], { id: "fake" }]) assert.throws(() => session.restore(backup));
  assert.deepEqual(session.list(scope), []);
});

test("linking the memory directory, a SQLite file or a sidecar cannot redirect storage", t => {
  const { home, directory, open } = setup(t);
  const outside = join(home, "outside");
  mkdirSync(outside);
  symlinkSync(outside, directory);
  assert.throws(open);
  rmSync(directory);
  mkdirSync(directory, { mode: 0o700 });
  const sample = join(outside, "sample");
  writeFileSync(sample, "untouched", { mode: 0o600 });
  for (const file of ["authority.sqlite", "lessons.sqlite", "authority.sqlite-journal", "lessons.sqlite-wal"]) {
    const target = join(directory, file);
    symlinkSync(sample, target);
    assert.throws(open);
    rmSync(target);
    linkSync(sample, target);
    assert.throws(open);
    rmSync(target);
    assert.equal(readFileSync(sample, "utf8"), "untouched");
  }
  chmodSync(directory, 0o755);
  assert.throws(open);
});
