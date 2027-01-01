import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parsePlan, parseReview, type Plan } from "@hecue/contracts";
import { allocationBalance, canFund, replay, totals, transition, type Event, type Limit, type Usage } from "@hecue/kernel";
import { append, load, recordEffect, sameDispatch, type History } from "../tools/runtime/journal.ts";
import { makePlan } from "../tools/runtime/plans.ts";

const fixture = makePlan("settings", "task", "0".repeat(64));
const managed = (limit: Limit = { maxCalls: 2 }) =>
  parsePlan({ ...fixture, writerId: "codex-writer", modelLimit: limit });
const approve = { type: "approved", grant: "model-consent", expires: 50000, model: true } as const;
const usage = { inputTokens: 97, cachedInputTokens: 20, outputTokens: 33 };
const start = (id: string, started: number, baseline = false): Extract<Event, { type: "started" }> => ({
  type: "started", grant: approve.grant, paths: baseline ? [] : ["index.html"],
  operation: { id, kind: baseline ? "baseline" : "candidate", started, limitMs: 1000,
    hypothesis: "Check request " + id, prediction: "The value persists on a fresh sign-in." },
});
const reserve = (operationId: string, at: number) => ({
  type: "reserved", operationId, at, grant: approve.grant, inputDigest: fixture.inputDigest,
  hostVersion: "0.180.0-alpha.5.1",
} as const);
const measured = (operationId: string, amount: Usage | null = usage): Event =>
  ({ type: "metered", operationId, usage: amount });
const stop = (operationId: string): Event =>
  ({ type: "stopped", operationId, elapsedMs: 321, reason: "Interrupted during collection." });

function receive(plan: Plan, id: string, baseline: boolean, amount: Usage | null = null): Event {
  const { taskId, projectId, revision, environmentId, criteria, writerId, request } = plan;
  const context = { taskId, projectId, revision, environmentId,
    candidateId: id, attemptId: id, buildId: "build-" + id };
  const review = parseReview({
    protocolVersion: 1, mode: "rehearsal", task: { ...context, criteria, writerId, request },
    evidence: criteria.map(({ id: criterionId }) => ({
      ...context, criterionId, reviewerId: "browser", method: "artifact",
      id: id + "." + criterionId, sourceId: id + "." + criterionId,
      outcome: baseline && criterionId === "S1" ? "violated" : "met",
      detail: "Synthetic lifecycle observation.",
    })),
  });
  return { type: "received", receipt: {
    review, elapsedMs: 250, patch: baseline ? null : id + "/change.patch",
    artifacts: [], manifest: plan.inputDigest, writer: baseline ? "none" : "codex", usage: amount,
  } };
}

function running(plan: Plan = managed()): Event[] {
  return [{ type: "planned", plan }, approve, start("base", 1000, true),
    receive(plan, "base", true), start("repair", 1500)];
}

const rates = { currency: "USD", limitMicros: 110, overheadMicros: 10, writerMicros: 100, reviewerMicros: 40 } as const;
const allocated = (limitMicros: number) => parsePlan({ ...managed(), modelLimit: {
  maxCalls: 3, allocation: { ...rates, limitMicros },
} });

test("a fixed allocation blocks an unaffordable launch before any effect and survives failure, replay and revision", () => {
  assert.throws(() => allocated(9), /overhead/);
  assert.throws(() => replay(running(allocated(109))), /allocation/);
  const plan = allocated(110);
  const before = running(plan);
  const held = replay([...before, reserve("repair", 1501)]);
  assert.equal(allocationBalance(held)?.remainingMicros, 0);
  assert.equal(allocationBalance(held)?.launches[0]?.status, "reserved");
  const unused = transition(held, { type: "unlaunched", operationId: "repair" });
  assert.equal(allocationBalance(unused)?.remainingMicros, 100);
  const uncertain = transition(held, measured("repair", null));
  assert.equal(allocationBalance(uncertain)?.committedMicros, 110);
  const later = transition(uncertain, measured("repair"));
  assert.equal(allocationBalance(later)?.committedMicros, 110);
  const stopped = replay([...before, reserve("repair", 1501), measured("repair"), stop("repair")]);
  const revision = { type: "revised", actor: "dev", reason: "Fresh assessment",
    plan: parsePlan({ ...plan, revision: 2 }) } as const;
  assert.throws(() => transition(stopped, { ...revision,
    plan: parsePlan({ ...allocated(111), revision: 2 }) }), /limits/);
  const reapproved = transition(transition(stopped, revision), approve);
  assert.deepEqual(allocationBalance(reapproved), allocationBalance(later));
  assert.equal(canFund(reapproved, "baseline"), true);
  assert.equal(canFund(reapproved, "candidate"), false);
});

test("paired planning and repair retain room for the required reviewer without arithmetic overflow", () => {
  const initial = replay([{ type: "planned", plan: allocated(150) }]);
  const account = { ...initial, plan: { ...initial.plan, outcomeReview: { writer: "w", reviewer: "r" } } };
  assert.equal(canFund(account, "design"), true);
  assert.equal(canFund(account, "candidate"), true);
  assert.equal(canFund(initial, "design"), false);
  const short = { ...account, plan: { ...account.plan, modelLimit: allocated(149).modelLimit! } };
  assert.equal(canFund(short, "design"), false);
  assert.equal(canFund(short, "candidate"), false);
  const pair = { ...account, attempts: [
    { ...start("a", 1).operation, kind: "design" as const },
    { ...start("b", 2).operation, kind: "challenge" as const },
  ], charges: ["a", "b"].map(attemptId => ({ attemptId, status: "settled" as const, usage })) };
  assert.deepEqual(allocationBalance(pair)?.launches.map(row => row.micros), [100, 40]);
  assert.equal(canFund(pair, "judge"), false);
  const huge = { ...account, plan: { ...account.plan, modelLimit: { maxCalls: 4,
    allocation: { ...rates, limitMicros: Number.MAX_SAFE_INTEGER, writerMicros: Number.MAX_SAFE_INTEGER - 10 } } } };
  assert.equal(canFund(huge, "candidate"), false);
});

test("only explicit model approval allows a reservation, and a mandatory money cap blocks approval", () => {
  const planned = replay([{ type: "planned", plan: managed() }]);
  assert.throws(() => transition(planned, { ...approve, model: false }), /approval/);
  assert.throws(() => transition(planned, { type: "approved", grant: "local", expires: 50000 }), /approval/);
  assert.throws(() => replay([{ type: "planned", plan: fixture }, approve]), /approval/);
  for (const hardLimitMicros of [0, 100]) {
    assert.throws(() => replay([{ type: "planned", plan: managed({ maxCalls: 1, hardLimitMicros }) }, approve]),
      /cannot be enforced/);
  }
});

test("reservation targets a running repair with a matching grant, input and deadline", () => {
  const before = running();
  const baseline = replay(before.slice(0, 3));
  assert.throws(() => transition(baseline, reserve("base", 1001)));
  const state = replay(before);
  assert.deepEqual(state.charges, []);
  const valid = reserve("repair", 1501);
  for (const patch of [
    { operationId: "base" }, { grant: "old" }, { inputDigest: "f".repeat(64) },
    { hostVersion: "" }, { at: 1499 }, { at: 2500 }, { at: 50000 },
  ]) assert.throws(() => transition(state, { ...valid, ...patch }));
  for (const type of ["paused", "revoked", "canceled"] as const) {
    const interrupted = transition(state, { type, at: 1500 });
    assert.throws(() => transition(interrupted, valid));
  }
  const reserved = transition(state, valid);
  assert.equal(totals(reserved.charges).reserved, 1);
  assert.throws(() => transition(reserved, valid), /[Dd]uplicate/);
  assert.throws(() => transition(state, measured("repair")));
});

test("restart holds an interrupted charge across resume and blocks any unmetered retry", async t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-usage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let history: History | undefined;
  const reservation = reserve("repair", 1501);
  for (const event of [...running(), reservation]) history = await append(root, history, event);
  const persisted = await load(root);
  assert.deepEqual(persisted, history);
  await assert.rejects(append(root, persisted, reservation));
  await assert.rejects(append(root, persisted, start("retry", 2000)));
  const stopped = await append(root, persisted, stop("repair"));
  const restarted = await load(root);
  assert.deepEqual(restarted, stopped);
  assert.equal(totals(restarted.state.charges).unknown, 1);
  const resumed = await append(root, restarted, { type: "resumed", at: 2000 });
  await assert.rejects(append(root, resumed, start("retry", 2020)), /unresolved/);
  assert.deepEqual(await load(root), resumed);
});

test("late usage and completion can settle after cancellation without reopening a task", () => {
  const plan = managed();
  const canceled = replay([...running(plan), reserve("repair", 1501), { type: "canceled", at: 1520 }]);
  const settled = transition(canceled, measured("repair"));
  const receipt = receive(plan, "repair", false, usage);
  const done = transition(settled, receipt);
  assert.equal(done.phase, "canceled");
  assert.equal(done.active, null);
  assert.equal(done.grant, null);
  assert.equal(totals(done.charges).totalTokens, 130);
  assert.equal(transition(done, receipt), done);
  assert.throws(() => transition(done, start("retry", 2500)));
});

test("unreserved, missing, duplicated or conflicting usage cannot accept a successful result", () => {
  const plan = managed();
  const state = replay(running(plan));
  const valid = receive(plan, "repair", false, usage);
  assert.throws(() => transition(state, valid), /usage/);
  const reserved = transition(state, reserve("repair", 1501));
  assert.throws(() => transition(reserved, measured("base")));
  assert.throws(() => transition(reserved, valid), /usage/);
  const pending = transition(reserved, measured("repair", null));
  assert.throws(() => transition(pending, valid), /usage/);
  const metered = transition(pending, measured("repair"));
  assert.throws(() => transition(metered, measured("repair")));
  assert.throws(() => transition(metered, receive(plan, "repair", false, { ...usage, inputTokens: 19 })), /usage/);
  const done = transition(metered, valid);
  assert.equal(done.phase, "finished");
  assert.equal(totals(done.charges).calls, 1);
});

test("a metered repair still consumes budget when its observer fails and rules are revised", () => {
  for (const limit of [{ maxCalls: 1 }, { maxCalls: 2, maxTokens: 130 }]) {
    const plan = managed(limit);
    const measuredFailure = replay([...running(plan), reserve("repair", 1501), measured("repair"), stop("repair")]);
    const revised = parsePlan({ ...plan, revision: 2 });
    const revision = { type: "revised", actor: "operator", reason: "Review again", plan: revised } as const;
    assert.throws(() => transition(measuredFailure, { ...revision, plan: parsePlan({ ...revised,
      modelLimit: { maxCalls: 3 } }) }), /limits/);
    const replacement = transition(measuredFailure, revision);
    assert.equal(replacement.grant, null);
    assert.equal(replacement.builds, 1);
    assert.equal(replacement.spentMs, 571);
    assert.deepEqual(replacement.charges, measuredFailure.charges);
    const reapproved = transition(replacement, { ...approve, grant: "next" });
    assert.throws(() => transition(reapproved, start("base2", 2000, true)), /grant/);
    const baseline = transition(reapproved, { ...start("base2", 2000, true), grant: "next" });
    const failed = transition(baseline, receive(revised, "base2", true));
    assert.throws(() => transition(failed, { ...start("retry", 2500), grant: "next" }),
      /Call limit|Token threshold/);
  }
});

test("a preflight stop costs an attempt but a replaced grant cannot authorize another reservation", () => {
  const canceledBeforeDispatch = replay([...running(), stop("repair")]);
  assert.equal(canceledBeforeDispatch.builds, 1);
  assert.equal(totals(canceledBeforeDispatch.charges).calls, 0);
  const revoked = transition(canceledBeforeDispatch, { type: "revoked", at: 1900 });
  const planning = transition(revoked, { type: "resumed", at: 1920 });
  assert.throws(() => transition(planning, start("retry", 2000)));
  const reapproved = transition(planning, { ...approve, grant: "replacement" });
  const replacement = transition(reapproved, { ...start("retry", 2000), grant: "replacement" });
  assert.throws(() => transition(replacement, reserve("retry", 2010)), /grant/);
  const accepted = transition(replacement, { ...reserve("retry", 2010), grant: "replacement" });
  assert.equal(totals(accepted.charges).calls, 1);
  assert.equal(accepted.builds, 2);
});

test("the managed writer cannot omit its model budget", () => {
  assert.throws(() => parsePlan({ ...fixture, writerId: "codex-writer" }));
});

test("a different writer cannot claim a metered result", () => {
  const plan = managed();
  const paid = replay([...running(plan), reserve("repair", 1501), measured("repair")]);
  const result = receive(plan, "repair", false, usage);
  assert.equal(result.type, "received");
  const changed = { ...result, receipt: { ...result.receipt, writer: "fixture" as const } };
  assert.throws(() => transition(paid, changed));
  assert.equal(transition(paid, result).phase, "finished");
});

test("usage binds to all token values regardless of JSON property order", () => {
  const plan = managed();
  const paid = replay([...running(plan), reserve("repair", 1501), measured("repair")]);
  for (const altered of [
    { ...usage, inputTokens: 98 }, { ...usage, outputTokens: 34 },
    { ...usage, cachedInputTokens: 19 }, { inputTokens: 97, outputTokens: 33 },
  ]) assert.throws(() => transition(paid, receive(plan, "repair", false, altered)));
  const reordered = { cachedInputTokens: 20, outputTokens: 33, inputTokens: 97 };
  const receipt = receive(plan, "repair", false, reordered);
  assert.equal(transition(paid, receipt).phase, "finished");
});

test("an exact late measurement reconciles an unknown stopped charge once without reviving cancellation", () => {
  const interrupted = replay([...running(), reserve("repair", 1501), stop("repair"),
    { type: "canceled", at: 1900 }]);
  assert.equal(interrupted.active, null);
  assert.equal(totals(interrupted.charges).unknown, 1);
  assert.throws(() => transition(interrupted, measured("base")));
  assert.throws(() => transition(interrupted, measured("repair", null)));
  const reconciled = transition(interrupted, measured("repair"));
  assert.equal(reconciled.phase, "canceled");
  assert.equal(reconciled.active, null);
  assert.equal(reconciled.grant, null);
  assert.equal(reconciled.spentMs, interrupted.spentMs);
  const cost = totals(reconciled.charges);
  assert.equal(cost.calls, 1);
  assert.equal(cost.totalTokens, 130);
  assert.equal(cost.unknown, 0);
  assert.throws(() => transition(reconciled, measured("repair")));
});

test("R3 a late result belongs only to the stopped, metered attempt while its successor holds a reservation", async t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-late-usage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = managed();
  let stale: History | undefined;
  for (const event of [...running(plan), reserve("repair", 1501), measured("repair")]) {
    stale = await append(root, stale, event);
  }
  const closed = await append(root, stale, stop("repair"));
  const resumed = await append(root, closed, { type: "resumed", at: 2000 });
  const next = await append(root, resumed, start("retry", 2020));
  const held = await append(root, next, reserve("retry", 2021));
  const a = receive(plan, "repair", false, usage);
  assert.equal(a.type, "received");
  // Simulate a collector still holding A's original journal head.
  const late = await recordEffect(root, a, stale);
  assert.equal(late.sequence, held.sequence + 1);
  assert.equal(await recordEffect(root, a, late), late);
  assert.equal(late.state.active?.id, "retry");
  assert.equal(late.state.phase, "running");
  assert.deepEqual(late.state.receipts, held.state.receipts);
  assert.deepEqual(late.state.stoppedAttempts?.[0]?.receipt, a.receipt);
  assert.equal(late.state.spentMs, 571);
  assert.deepEqual(late.state.charges, held.state.charges);
  assert.equal(totals(late.state.charges).totalTokens, 130);
  assert.equal(totals(late.state.charges).reserved, 1);
  assert.equal(sameDispatch(held, late), true);
  assert.equal(sameDispatch(next, late), false);
  await assert.rejects(append(root, late, { ...a, receipt: { ...a.receipt, elapsedMs: 249 } }), /Conflicting/);
  const paid = await append(root, late, measured("retry"));
  const done = await append(root, paid, receive(plan, "retry", false, usage));
  assert.deepEqual(done.state.receipts.map(r => r.review.task.attemptId), ["base", "retry"]);
  assert.equal(done.state.phase, "finished");
  assert.equal(done.state.spentMs, 821);
  assert.equal(totals(done.state.charges).totalTokens, 260);
  assert.equal(totals(done.state.charges).calls, 2);
  for (let i = 0; i < 2; i++) assert.deepEqual(await load(root), done);
});

test("R3 stopped results require independent accounting and the original dispatch, including across revisions", () => {
  const plan = managed();
  const a = receive(plan, "repair", false, usage);
  assert.equal(a.type, "received");
  const unpaid = replay([...running(plan), reserve("repair", 1501), stop("repair")]);
  assert.throws(() => transition(unpaid, a), /usage/);
  assert.throws(() => transition(replay([...running(plan), stop("repair")]), a), /usage/);
  const closed = transition(unpaid, measured("repair"));
  const mismatch = receive(plan, "repair", false, { ...usage, outputTokens: 35 });
  assert.throws(() => transition(closed, mismatch), /usage/);
  for (const bad of [
    { elapsedMs: 322 }, { patch: "other/change.patch" }, { writer: "fixture" as const },
    { artifacts: [{ file: "other/proof.json", bytes: 1, sha256: "0".repeat(64) }] },
  ]) assert.throws(() => transition(closed, { ...a, receipt: { ...a.receipt, ...bad } }));
  const revised = parsePlan({ ...plan, revision: 2 });
  const next = transition(closed, { type: "revised", actor: "operator", reason: "Repeat checks", plan: revised });
  assert.throws(() => transition(next, receive(revised, "repair", false, usage)), /dispatch/);
  for (const state of [next, transition(closed, { type: "revoked", at: 2000 }),
    transition(closed, { type: "canceled", at: 2000 })]) {
    const result = transition(state, a);
    assert.deepEqual(result.stoppedAttempts?.[0]?.receipt, a.receipt);
    assert.equal(result.phase, state.phase);
    assert.equal(result.suspended, state.suspended);
    assert.equal(result.grant, null);
    assert.equal(result.receipts, state.receipts);
    assert.equal(result.spentMs, 571);
    assert.equal(transition(result, a), result);
  }
});

test("only a confirmed nonlaunch can release an open reservation before a stop", () => {
  const held = replay([...running(), reserve("repair", 1501)]);
  const release = { type: "unlaunched", operationId: "repair" } as const;
  const voided = transition(held, release);
  assert.equal(totals(voided.charges).calls, 0);
  assert.equal(totals(voided.charges).voided, 1);
  assert.throws(() => transition(voided, release));
  assert.throws(() => transition(transition(held, stop("repair")), release));
  assert.throws(() => transition(transition(held, measured("repair")), release));
});

test("a concurrent revocation preserves measured usage without repeating dispatch", async t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-meter-race-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let h: History | undefined;
  for (const event of [...running(), reserve("repair", 1501)]) h = await append(root, h, event);
  const stale = await load(root);
  await append(root, stale, { type: "revoked", at: 1560 });
  const measured = await recordEffect(root, { type: "metered", operationId: "repair", usage }, stale);
  assert.equal(measured.state.grant, null);
  assert.equal(measured.state.phase, "waiting");
  const ledger = totals(measured.state.charges);
  assert.equal(ledger.calls, 1);
  assert.equal(ledger.totalTokens, 130);
  assert.deepEqual(await load(root), measured);
});
