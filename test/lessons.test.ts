import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { openLessonRehearsal, type LessonGrant } from "../tools/lessons.ts";

const scope = { projectId: "synthetic", version: "v1", category: "poster" };
const grant: LessonGrant = {
  ...scope, grantId: "g1", observationId: "trial", sourceRevision: 3,
  expiresAtMs: 100, allowReuse: true, source: "synthetic-observation",
};
const original = {
  failure: "A preview looked like the original.",
  repair: "Show the dimensions.",
  measuredEffect: "The fixture renders dimensions at both widths.",
  appliesWhen: "The originals differ in size.",
  counterexample: "Equal dimensions require another cue.",
};
const revised = { ...original, repair: "Show dimensions beside Download original." };

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "hecue-lessons-"));
  const path = join(root, "project.sqlite");
  let time = 50;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const open = (g = grant) => openLessonRehearsal(path, g, g, () => time)!;
  return { path, open, setTime: (ms: number) => { time = ms; } };
}

test("project lessons are disabled by default and refuse missing consent or scope changes", t => {
  const { path } = setup(t);
  assert.equal(openLessonRehearsal(path, scope), undefined);
  for (const changed of [{ category: "settings" }, { projectId: "other" }, { version: "v2" }]) {
    assert.throws(() => openLessonRehearsal(path, { ...scope, ...changed }, grant), /scope/);
  }
  for (const invalid of [{ allowReuse: false }, { source: "private-study" }, { observationId: "" }]) {
    assert.throws(() => openLessonRehearsal(path, scope, { ...grant, ...invalid } as LessonGrant), /grant/);
  }
  assert.equal(existsSync(path), false);
});

test("correction and withdrawal survive restart, stale handles and payload restoration", t => {
  const { open, path } = setup(t);
  const session = open();
  session.record(original);
  assert.deepEqual(session.inspect(), { lesson: original, grant });
  const first = session.exportBackup()!;
  const stale = open();
  session.correct(revised);
  assert.equal(stale.suggest()?.repair, revised.repair);
  session.close();

  const restarted = open();
  assert.equal(restarted.restore(first), false);
  assert.deepEqual(restarted.inspect()?.lesson, revised);
  const current = restarted.exportBackup()!;
  const storage = new DatabaseSync(path);
  // Even a copied stale payload in the content table cannot bypass current authority.
  storage.prepare("UPDATE lessons SET payload = ?").run(first);
  assert.equal(restarted.inspect(), undefined);
  assert.equal(restarted.suggest(), undefined);
  storage.exec("DELETE FROM lessons");
  assert.equal(restarted.inspect(), undefined);
  assert.equal(restarted.restore(current + " "), false);
  assert.equal(restarted.restore(current), true);
  assert.equal(restarted.suggest()?.repair, revised.repair);
  restarted.revoke();
  assert.equal(storage.prepare("SELECT COUNT(*) AS count FROM lessons").get()?.count, 0);
  storage.close();
  assert.equal(stale.suggest(), undefined);
  assert.throws(() => stale.correct(original), /permit/);
  stale.close();
  restarted.close();

  const fresh = open();
  assert.equal(fresh.restore(first), false);
  assert.equal(fresh.restore(current), false);
  assert.equal(fresh.inspect(), undefined);
  assert.equal(fresh.suggest(), undefined);
  assert.equal(fresh.exportBackup(), undefined);
  assert.throws(() => fresh.record(original), /permit/);
  fresh.close();
});

test("project, version, category, source revision, grant and expiry filter every lookup", t => {
  const { path, open, setTime } = setup(t);
  const session = open();
  session.record(original);
  const snapshot = session.exportBackup()!;
  for (const change of [
    { projectId: "other" }, { category: "settings" }, { version: "v2" }, { grantId: "g2" },
    { observationId: "other" }, { sourceRevision: 4 }, { expiresAtMs: 200 },
  ]) {
    const other = open({ ...grant, ...change });
    assert.equal(other.inspect(), undefined);
    assert.equal(other.suggest(), undefined);
    assert.equal(other.restore(snapshot), false);
    other.close();
  }
  const blank = openLessonRehearsal(path + ".new", scope, grant, () => 50)!;
  assert.equal(blank.restore(snapshot), false);
  blank.close();
  assert.equal(session.suggest()?.sourceRevision, 3);
  setTime(100);
  assert.equal(session.suggest(), undefined);
  assert.equal(session.inspect(), undefined);
  assert.equal(session.restore(snapshot), false);
  assert.throws(() => session.correct(revised), /Inactive/);
  session.revoke();
  session.close();
});
