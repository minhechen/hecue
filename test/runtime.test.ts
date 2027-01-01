import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { parsePlan, parseReview } from "@hecue/contracts";
import { replay, transition, type Event, type Receipt, type State } from "@hecue/kernel";
import { append, load, upgradeCopy } from "../tools/runtime/journal.ts";
import { makePlan } from "../tools/runtime/plans.ts";
import { report } from "../tools/runtime/report.ts";
import { describe } from "../tools/runtime/evidence.ts";

const plan = makePlan("settings", "task", "0".repeat(64));
const init: Event = { type: "planned", plan };
const approved: Event = { type: "approved", grant: "local", expires: 10000000 };
const ready = replay([init, approved]);
const start = (id: string, baseline = false): Event => ({
  type: "started", grant: "local", paths: baseline ? [] : ["index.html"],
  operation: { id, started: 10, limitMs: 12000, kind: baseline ? "baseline" : "candidate",
    hypothesis: id, prediction: "The value persists." },
});
function receive(state: State): Event & { type: "received" } {
  const id = state.active!.id;
  const context = {
    taskId: plan.taskId, projectId: plan.projectId, revision: 1, candidateId: id,
    buildId: "b" + id, attemptId: id, environmentId: plan.environmentId,
  };
  const review = parseReview({
    mode: "rehearsal", protocolVersion: 1,
    task: { ...context, request: plan.request, writerId: plan.writerId, criteria: plan.criteria },
    evidence: [{ ...context, id, criterionId: "S1", method: "artifact", reviewerId: "browser",
      sourceId: "file", outcome: "violated", detail: "A failed read" }],
  });
  const receipt: Receipt = { review, elapsedMs: 12, patch: id === "A" ? null : "edit.patch",
    artifacts: [], manifest: "mock" };
  return { type: "received", receipt };
}
function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "hecue-task-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a plan covers every goal, binds judges and orders prerequisites before consumers", () => {
  const one = plan.steps[0]!;
  const two = plan.steps[1]!;
  assert.deepEqual(parsePlan({ ...plan, steps: [two, one] }), plan);
  for (const change of [
    { goals: [...plan.goals, "uncovered"] },
    { steps: [{ ...one, after: [two.id] }, two] },
    { steps: [one, { ...two, after: ["unknown"] }] },
    { steps: [one, { ...two, skill: "design-review" }] },
    { writerId: "browser" }, { budget: { ...plan.budget, reserveMs: plan.budget.totalMs } },
  ]) assert.throws(() => parsePlan({ ...plan, ...change }));
  assert.ok(Object.isFrozen(plan.criteria));
});

test("R3 old duplicate receipts cannot affect the next build or double-charge", () => {
  const a = transition(ready, start("A", true));
  const late = receive(a);
  const b = transition(transition(a, late), start("B"));
  assert.equal(transition(b, late), b);
  assert.equal(b.spentMs, 12);
  assert.equal(b.active?.id, "B");
  assert.throws(() => transition(b, { ...late, receipt: { ...late.receipt, elapsedMs: 13 } }), /Conflicting/);
});

test("R4 two restarts after dispatch preserve the unknown effect and block a second writer", async t => {
  const root = temp(t);
  let history = await append(root, undefined, init);
  history = await append(root, history, approved);
  const dispatch = start("A", true);
  history = await append(root, history, dispatch);
  for (let i = 0; i < 2; i++) {
    const resumed = await load(root);
    assert.deepEqual(resumed, history);
    await assert.rejects(append(root, resumed, dispatch), /not ready/);
  }
  const receipt = receive(history.state);
  const settled = await append(root, history, receipt);
  assert.deepEqual(await append(root, settled, receipt), settled);
  assert.equal((await load(root)).state.spentMs, 12);
});

test("R5 revocation forces a new approval and late completion cannot reopen cancellation", () => {
  const paused = transition(ready, { type: "paused", at: 10 });
  const revoked = transition(paused, { type: "revoked", at: 11 });
  const resumed = transition(revoked, { type: "resumed", at: 12 });
  assert.equal(resumed.phase, "planning");
  assert.throws(() => transition(resumed, start("A", true)));
  const running = transition(ready, start("A", true));
  const done = transition(transition(running, { type: "canceled", at: 12 }), receive(running));
  assert.equal(done.phase, "canceled");
  assert.equal(done.spentMs, 12);
  assert.throws(() => transition(done, start("B")));
});

test("R6 reserve and build limit include failed and stopped attempts", () => {
  assert.throws(() => transition({ ...ready, spentMs: 1500000 }, start("A", true)), /Budget/);
  const a = transition(ready, start("A", true));
  let current = transition(a, receive(a));
  const outside = start("Z");
  if (outside.type === "started") {
    assert.throws(() => transition(current, { ...outside, paths: ["other.html"] }), /outside/);
  }
  for (const id of ["B", "C", "D"]) {
    const attempt = transition(current, start(id));
    current = transition(attempt, receive(attempt));
  }
  assert.throws(() => transition(current, start("E")), /Build limit/);
  const stopped = transition(transition(a, receive(a)), start("B"));
  assert.equal(transition(stopped, { type: "stopped", operationId: "B", elapsedMs: 320, reason: "timeout" }).builds, 1);
});

test("R8 changes require a new revision, preserve history and reopen verification", () => {
  const a = transition(ready, start("A", true));
  const original = transition(a, receive(a));
  const revision = parsePlan({ ...plan, revision: 2 });
  const edit = { type: "revised", plan: revision, actor: "operator", reason: "Different user goal" } as const;
  assert.throws(() => transition(original, { ...edit, actor: "" }));
  assert.throws(() => transition(original, { ...edit, plan }));
  const next = transition(original, edit);
  assert.equal(next.receipts.length, 0);
  assert.equal(original.receipts.length, 1);
  assert.equal(next.spentMs, original.spentMs);
  assert.equal(next.phase, "planning");
});

test("one competing writer wins, replay checks integrity and migration only touches a copy", async t => {
  const root = temp(t);
  const history = await append(root, undefined, init);
  const races = await Promise.allSettled([append(root, history, approved), append(root, history, approved)]);
  assert.equal(races.filter(r => r.status === "fulfilled").length, 1);
  const db = new DatabaseSync(join(root, "state.sqlite"));
  try {
    assert.equal(db.prepare("PRAGMA journal_mode").get()!.journal_mode, "wal");
    db.exec("DROP INDEX by_digest; PRAGMA user_version=1");
    const copy = temp(t);
    const upgraded = await upgradeCopy(root, copy);
    assert.deepEqual(upgraded.state, ready);
    assert.equal(db.prepare("PRAGMA user_version").get()!.user_version, 1);
    db.exec("UPDATE events SET body='{}' WHERE sequence=1");
    await assert.rejects(load(root), /integrity/);
    assert.deepEqual(await load(copy), upgraded);
  } finally { db.close(); }
});

test("R6 an exhausted non-model task never recommends another repair", t => {
  const root = temp(t);
  writeFileSync(join(root, "reading.json"), "{}");
  const setup: Event = { type: "planned", plan: parsePlan({ ...plan, budget: {
    ...plan.budget, totalMs: plan.budget.reserveMs + 12000,
  } }) };
  const events = [setup, approved, start("A", true)];
  const observed = receive(replay(events));
  events.push({ type: "received", receipt: { ...observed.receipt, elapsedMs: 12000,
    artifacts: [describe(root, "reading.json", "file")] } });
  const state = replay(events);
  assert.throws(() => transition(state, start("B")), /Budget exhausted/);
  const data = report(root, { state, events, rows: [], sequence: events.length, digest: "sample" }, true);
  assert.equal(data.status, "failed");
  assert.equal(data.cost.remainingMs, data.cost.reservedMs);
  assert.match(data.next, /budget exhausted/i);
});
