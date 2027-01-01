import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePlan, parseReview, type Intent } from "@hecue/contracts";
import { assess, needsJudgment, replay, reserve, totals, transition, type Attempt, type Event } from "@hecue/kernel";
import { projectPlan } from "../tools/project/plan.ts";

const entry = "format.ts", request = "Trim titles without changing their case.";
const digest = "a".repeat(64), changed = "b".repeat(64), grant = "granted";
const models = { writer: "model-a", reviewer: "model-b" };
const limit = { includesPlanning: true, judging: true, maxCalls: 6 } as const;
const usage = { inputTokens: 15, outputTokens: 4 };

function plan(stage: Intent["stage"]) {
  const count = stage === "mapped" ? 0 : stage === "drafted" ? 2 : 3;
  const checks = [" Title ", "MiXeD", "\tTitle"].slice(0, count).map((arg, i) => ({
    id: "check-" + i, kind: "node" as const, entry, expectation: request, args: [arg],
    stdin: "", stdout: arg.trim() + "\n", stderr: "", exitCode: 0,
  }));
  return projectPlan("format", digest, {
    projectId: "format", request, files: [entry], writable: [entry], share: [entry], checks,
  }, limit, {
    stage, entries: [{ path: entry, kind: "node" }], imports: [], external: [], scripts: [],
    omitted: 0, warnings: [], primaryCount: Math.min(2, count), assumptions: [],
    categories: (["target", "control", "boundary"] as const).slice(0, count),
    risks: stage === "locked" ? ["Punctuation and tabs"] : [],
    ...(stage === "locked" && { questions: ["Is the original spelling preserved?"] }),
  }, undefined, "observe-v1", models);
}

const mapped = plan("mapped"), draft = plan("drafted"), locked = plan("locked");
function start(kind: Attempt["kind"], started: number, id = String(kind)) {
  return { type: "started", grant, paths: kind === "candidate" ? [entry] : [],
    operation: { id, kind, started, limitMs: 50, hypothesis: "Trim spaces", prediction: "Keep case" } } as const;
}
function hold(operationId: string, at: number, model: string, sourceDigest = digest) {
  return { type: "reserved", operationId, grant, at, inputDigest: digest, sourceDigest, model, hostVersion: "test" } as const;
}
function meter(operationId: string) {
  return { type: "metered", operationId, usage } as const;
}

const approved: Event[] = [
  { type: "planned", plan: mapped }, { type: "approved", grant, expires: 9000, model: true },
];
const design = [...approved, start("design", 100), hold("design", 101, models.writer), meter("design")];
const challenge: Event[] = [...design, { type: "prepared", operationId: "design", plan: draft, elapsedMs: 5 },
  start("challenge", 200)];
const baseline: Event[] = [...challenge, hold("challenge", 201, models.reviewer), meter("challenge"),
  { type: "prepared", operationId: "challenge", plan: locked, elapsedMs: 5 }, start("baseline", 300)];

function receive(attemptId = "baseline", outcome: "met" | "violated" | "missing" = "met") {
  const { taskId, projectId, revision, environmentId, criteria, writerId } = locked;
  const original = attemptId === "baseline", buildId = original ? digest : changed;
  const binding = { taskId, projectId, revision, environmentId, attemptId, candidateId: attemptId, buildId };
  const review = parseReview({
    protocolVersion: 1, mode: "project", task: { ...binding, request, criteria, writerId },
    evidence: criteria.filter(c => c.method === "artifact" && (outcome !== "missing" || c.id !== "check-0"))
      .map(({ id, reviewerIds }) => ({
        ...binding, criterionId: id, reviewerId: reviewerIds[0], method: "artifact", detail: "Observed output.",
        id: attemptId + "." + id, sourceId: attemptId + "." + id, outcome: id === "check-0" ? outcome : "met",
      })),
  });
  return { type: "received" as const, receipt: { review, artifacts: [], elapsedMs: 5, manifest: buildId,
    patch: original ? null : attemptId + "/change.patch", writer: original ? "none" as const : "codex" as const,
    usage: original ? null : usage } };
}

function verdict(attemptId = "baseline", operationId = "judge", outcome: "met" | "violated" = "met") {
  const { review } = receive(attemptId).receipt;
  const id = attemptId + ".outcome-review";
  const observation = { ...review.evidence[0], id, sourceId: id, criterionId: "outcome-review",
    reviewerId: "outcome-judge", method: "design-review", detail: "Check the observed spelling.", outcome };
  const file = attemptId + "/evidence/" + operationId + ".judgment.json";
  return { type: "judged" as const, operationId, elapsedMs: 8, uncertain: false,
    review: parseReview({ ...review, evidence: [...review.evidence, observation] }),
    artifact: { sourceId: id, file, sha256: "e".repeat(64), bytes: 145 } };
}

const clean = [...baseline, receive()];
const held = [...clean, start("judge", 400), hold("judge", 401, models.reviewer)];
const settled = [...held, meter("judge")];

test("independent review extends only its own budget and pins the writer and reviewer", () => {
  for (const maxCalls of [4, 8]) assert.equal(reserve([], "id", { ...limit, maxCalls }).length, 1);
  for (const maxCalls of [3, 9]) assert.throws(() => reserve([], "id", { ...limit, maxCalls }));
  assert.throws(() => reserve([], "id", { maxCalls: 4, judging: true }));
  assert.throws(() => reserve([], "id", { maxCalls: 6, includesPlanning: true }));
  assert.throws(() => parsePlan({ ...mapped, outcomeReview: { ...models, reviewer: models.writer } }));
  assert.throws(() => replay([...approved, start("design", 100), hold("design", 101, models.reviewer)]), /selector/);
  assert.throws(() => replay([...challenge, hold("challenge", 201, models.writer)]), /selector/);
  const swapped = { writer: models.reviewer, reviewer: models.writer };
  assert.throws(() => replay([...design, { type: "prepared", operationId: "design", elapsedMs: 5,
    plan: { ...draft, outcomeReview: swapped } }]), /authority/);
  assert.throws(() => replay([...clean, { type: "revised", actor: "owner", reason: "swap",
    plan: { ...locked, revision: 2, outcomeReview: swapped } }]), /writer limits/);
});

test("all other criteria must pass before a judgment can run on the latest measured build", () => {
  for (const status of ["missing", "violated"] as const) {
    const previous = replay([...baseline, receive("baseline", status)]);
    assert.equal(needsJudgment(previous), false);
    assert.throws(() => transition(previous, start("judge", 400)));
  }
  const first = replay(clean);
  assert.equal(first.phase, "ready");
  assert.equal(assess(first.receipts[0]!.review).status, "pending");
  assert.equal(needsJudgment(first), true);
  assert.throws(() => transition(first, start("candidate", 400)), /judgment/);
  assert.throws(() => transition(first, { ...start("judge", 400), paths: [entry] }), /judgment/);
  assert.throws(() => transition(first, start("judge", 400, "../evidence")), /judgment/);
  const failed = replay([...settled, verdict("baseline", "judge", "violated")]);
  assert.equal(failed.phase, "ready");
  assert.equal(needsJudgment(failed), false);
  const editing = transition(failed, start("candidate", 500));
  assert.throws(() => transition(editing, hold("candidate", 501, models.reviewer)), /selector/);
  const repaired = transition(transition(transition(editing, hold("candidate", 501, models.writer)),
    meter("candidate")), receive("candidate"));
  assert.equal(needsJudgment(repaired), true);
  const judge = transition(repaired, start("judge", 600, "again"));
  assert.throws(() => transition(judge, hold("again", 601, models.reviewer)), /Stale/);
  assert.throws(() => transition(judge, hold("again", 601, models.writer, changed)), /selector/);
  const charged = transition(transition(judge, hold("again", 601, models.reviewer, changed)), meter("again"));
  assert.throws(() => transition(charged, verdict("baseline", "again")), /another build/);
  const pass = transition(charged, verdict("candidate", "again"));
  assert.equal(pass.phase, "finished");
  assert.equal(pass.active, null);
  assert.equal(pass.builds, 1);
  assert.equal(pass.spentMs, 36);
  assert.equal(totals(pass.charges).calls, 5);
  assert.equal(pass.receipts.length, 2);
  assert.equal(pass.receipts[1]!.artifacts.at(-1)?.file, "candidate/evidence/again.judgment.json");
  assert.equal(assess(pass.receipts[1]!.review).status, "passed");
});

test("judgment requires a metered call and a single bound observation with its own source", () => {
  const event = verdict(), { review, artifact } = event;
  assert.throws(() => replay([...baseline, { type: "received", receipt: { ...receive().receipt, review } }]), /separate/);
  assert.throws(() => replay([...clean, { type: "reviewed", review, artifact }]));
  assert.throws(() => replay([...held, event]), /usage/);
  const current = replay(settled);
  for (const change of [{ uncertain: true }, { operationId: "other" }, { elapsedMs: 51 },
    { artifact: { ...artifact, file: "other.json" } }, { artifact: { ...artifact, sourceId: "other" } },
    { review: { ...review, evidence: review.evidence.slice(1) } },
    { review: { ...review, evidence: review.evidence.map(e => ({ ...e, id: "x" })) } }]) {
    assert.throws(() => transition(current, { ...event, ...change }));
  }
  assert.throws(() => transition(transition(current, event), event));
  const uncertain = transition(current, { ...verdict("baseline", "judge", "violated"), uncertain: true });
  assert.equal(uncertain.phase, "waiting");
  assert.match(uncertain.controlDiscrepancy!, /inconclusive/);
  assert.throws(() => transition(uncertain, { type: "resumed", at: 500 }), /inconclusive/);
  assert.throws(() => transition(uncertain, start("candidate", 500)), /inconclusive/);
});

test("pausing, revoking, cancellation and unresolved usage bar judgments until reconciled", () => {
  for (const type of ["paused", "revoked", "canceled"] as const) {
    const state = replay([...settled, { type, at: 405 }]);
    assert.throws(() => transition(state, verdict()));
  }
  const stopped = replay([...held, { type: "stopped", operationId: "judge", reason: "interrupted", elapsedMs: 10 },
    { type: "resumed", at: 420 }]);
  assert.throws(() => transition(stopped, start("judge", 500, "retry")), /unresolved/);
  const charged = transition(stopped, meter("judge"));
  const retry = transition(charged, start("judge", 500, "retry"));
  const ready = transition(transition(retry, hold("retry", 501, models.reviewer)), meter("retry"));
  const finished = transition(ready, verdict("baseline", "retry"));
  assert.equal(finished.phase, "finished");
  assert.equal(finished.builds, 0);
  assert.equal(finished.receipts.length, 1);
  assert.equal(totals(finished.charges).calls, 4);
});

test("an exhausted rejected review needs a new explicit grant to fund one more pair", () => {
  const history: Event[] = [...baseline, receive("baseline", "violated")];
  for (const [i, id] of ["first", "second"].entries()) {
    const t = 400 + 200 * i;
    history.push(start("candidate", t, id), hold(id, t + 1, models.writer, i ? changed : digest), meter(id), receive(id),
      start("judge", t + 100, "check-" + id), hold("check-" + id, t + 101, models.reviewer, changed), meter("check-" + id),
      verdict(id, "check-" + id, "violated"));
  }
  const original = replay(history);
  assert.equal(totals(original.charges).calls, 6);
  const renew = { type: "extended", previousGrant: grant, grant: "new-grant", at: 800, maxCalls: 8 } as const;
  const next = transition(original, renew);
  assert.equal(next.plan.modelLimit!.maxCalls, 8);
  assert.equal(original.plan.modelLimit!.maxCalls, 6);
  assert.deepEqual(next.receipts, original.receipts);
  assert.deepEqual(next.charges, original.charges);
  assert.equal(next.spentMs, original.spentMs);
  assert.equal(next.grant!.expires, original.grant!.expires);
  assert.throws(() => transition(original, start("candidate", 801, "third")), /limit/);
  assert.throws(() => transition(next, start("candidate", 801, "third")), /grant/);
  assert.throws(() => transition(replay(clean), renew));
  for (const change of [{ maxCalls: 9 }, { maxCalls: 7 }, { grant }, { at: 9001 }, { previousGrant: "old" }]) {
    assert.throws(() => transition(original, { ...renew, ...change }));
  }
  assert.throws(() => transition(next, renew));
  assert.throws(() => transition(transition(original, { type: "revoked", at: 799 }), renew));
});

function proposal({ maxCalls = 5, maxTokens = 100, maxBuilds = 3, expires = 60_000 } = {}) {
  const history = baseline.map((event): Event => {
    if (event.type === "approved") return { ...event, expires };
    if (!("plan" in event)) return event;
    return { ...event, plan: parsePlan({ ...event.plan,
      outcomeReview: { ...models, guidance: "targeted-v1" }, modelLimit: { ...limit, maxCalls, maxTokens },
      budget: { ...event.plan.budget, maxBuilds } }) };
  });
  return replay([...history, receive("baseline", "violated"), start("candidate", 400),
    hold("candidate", 401, models.writer)]);
}

const rejected = { type: "stopped", operationId: "candidate", elapsedMs: 5,
  correction: "anchor", reason: "Expected one exact project target" } as const;

test("a corrected proposal uses the same measured source and consumes a fresh attempt and review", () => {
  const paid = transition(proposal(), meter("candidate"));
  for (const correction of ["anchor", "ambiguous", "overlap", "unchanged", "count"] as const) {
    const accepted = transition(paid, { ...rejected, correction });
    assert.deepEqual(accepted.correction, { operationId: "candidate", hint: correction });
    assert.equal(accepted.phase, "ready");
    assert.equal(accepted.active, null);
    assert.equal(accepted.builds, 1);
    assert.equal(accepted.spentMs, 20);
    assert.deepEqual(accepted.receipts, paid.receipts);
    assert.equal(totals(accepted.charges).calls, 3);
  }
  const ready = transition(paid, rejected);
  assert.throws(() => transition(ready, rejected), /Unknown stop/);
  assert.throws(() => transition(ready, start("candidate", 500)), /Duplicate attempt/);
  const retry = transition(ready, start("candidate", 500, "corrected"));
  assert.throws(() => transition(retry, hold("corrected", 501, models.writer, changed)), /Stale/);
  const corrected = transition(transition(retry, hold("corrected", 501, models.writer)), meter("corrected"));
  assert.throws(() => transition(corrected, { ...rejected, operationId: "corrected" }), /Invalid edit correction/);
  const measured = transition(corrected, receive("corrected"));
  assert.equal(needsJudgment(measured), true);
  const reviewing = transition(measured, start("judge", 600));
  const judged = transition(transition(reviewing, hold("judge", 601, models.reviewer, changed)), meter("judge"));
  const finished = transition(judged, verdict("corrected"));
  assert.equal(finished.phase, "finished");
  assert.equal(finished.builds, 2);
  assert.equal(totals(finished.charges).calls, 5);
});

test("a revision keeps the consumed correction alongside prior charges and attempts", () => {
  const ready = transition(transition(proposal(), meter("candidate")), rejected);
  const revised = transition(ready, { type: "revised", actor: "owner", reason: "shorten budget",
    plan: { ...ready.plan, revision: 2, budget: { ...ready.plan.budget, maxBuilds: 2 } } });
  assert.deepEqual(revised.charges, ready.charges);
  assert.deepEqual(revised.attempts, ready.attempts);
  assert.equal(revised.builds, 1);
  assert.deepEqual(revised.correction, ready.correction);
});

test("automatic correction never overrides a stop, incomplete metering or insufficient repair and review budget", () => {
  const pending = proposal();
  const unknown = transition(pending, { type: "metered", operationId: "candidate", usage: null });
  const voided = transition(pending, { type: "unlaunched", operationId: "candidate" });
  const legacy = replay([...baseline, receive("baseline", "violated"), start("candidate", 400),
    hold("candidate", 401, models.writer), meter("candidate")]);
  for (const ineligible of [pending, unknown, voided, legacy]) {
    assert.throws(() => transition(ineligible, rejected), /Invalid edit correction/);
  }
  const paid = transition(pending, meter("candidate"));
  for (const type of ["paused", "revoked", "canceled"] as const) {
    const stopped = transition(transition(paid, { type, at: 403 }), rejected);
    assert.equal(stopped.phase, type === "canceled" ? "canceled" : "waiting");
    assert.equal(stopped.correction, undefined);
    assert.equal(totals(stopped.charges).calls, 3);
    assert.throws(() => transition(stopped, start("candidate", 500, "late")));
  }
  const maxTokens = totals(paid.charges).totalTokens;
  const expires = paid.active!.started + rejected.elapsedMs + 10_000;
  for (const limits of [{ maxCalls: 4 }, { maxTokens }, { maxBuilds: 1 }, { expires }]) {
    const blocked = transition(transition(proposal(limits), meter("candidate")), rejected);
    assert.equal(blocked.phase, "waiting");
    assert.equal(blocked.correction, undefined);
    assert.equal(blocked.active, null);
  }
  assert.equal(transition(paid, { ...rejected, elapsedMs: 51 }).phase, "waiting");
});
