import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGrantCheck, parseReview, type Observation } from "@hecue/contracts";
import { assess, checkGrant } from "@hecue/kernel";

const scope = {
  projectId: "web", taskId: "task-1", buildId: "B", attemptId: "try-2",
  candidateId: "candidate-2", environmentId: "narrow", revision: 3,
};
const rule = {
  id: "F1", expectation: "The saved file is the requested original.",
  reviewerIds: ["tester"], method: "artifact", required: true,
};
const task = { ...scope, writerId: "author", request: "Save a file.", criteria: [rule] };
const packet = { protocolVersion: 1, mode: "rehearsal", task };
const positive: Observation = {
  ...scope, criterionId: rule.id, id: "r1", sourceId: "file", reviewerId: "tester",
  method: "artifact", outcome: "met", detail: "The file matches.",
};

function review(evidence: Observation[], criteria = task.criteria) {
  return assess(parseReview({ ...packet, evidence, task: { ...task, criteria } }));
}

test("A04-A06 independent findings are bound to a single build and eligible source", () => {
  assert.equal(review([positive]).status, "passed");
  const mismatches: Partial<Observation>[] = [
    { reviewerId: task.writerId }, { reviewerId: "another" }, { taskId: "other" },
    { projectId: "other" }, { criterionId: "F2" }, { environmentId: "wide" },
    { attemptId: "old" }, { revision: 2 }, { candidateId: "old" },
    { buildId: "A" }, { method: "user-observation" },
  ];
  for (const change of mismatches) {
    const report = review([{ ...positive, ...change }]);
    assert.equal(report.status, "pending", JSON.stringify(change));
    assert.equal(report.excluded[0]?.id, positive.id);
    assert.deepEqual(report.findings[0]?.evidenceIds, []);
  }
  const self = { ...rule, reviewerIds: [task.writerId] };
  assert.equal(review([{ ...positive, reviewerId: task.writerId }], [self]).status, "pending");
});

test("missing proof and an empty or ranking-only rubric never pass", () => {
  assert.equal(review([]).status, "pending");
  assert.equal(review([], []).status, "pending");
  assert.equal(review([positive], [{ ...rule, required: false }]).status, "pending");
  const optional = { ...rule, id: "V1", required: false };
  assert.equal(review([positive], [rule, optional]).status, "passed");
});

test("a valid violation takes priority while unresolved checks stay visible", () => {
  const failure = { ...positive, id: "r2", outcome: "violated" as const };
  const report = review([positive, failure], [rule, { ...rule, id: "U1" }]);
  assert.equal(report.status, "failed");
  assert.deepEqual(report.findings.map(f => f.status), ["failed", "pending"]);
});

test("design review requires every named reviewer and exposes a disagreement", () => {
  const design = { ...rule, method: "design-review", reviewerIds: ["tester", "second"] };
  const first: Observation = { ...positive, method: "design-review" };
  const second = { ...first, id: "r2", reviewerId: "second" };
  assert.equal(review([first], [design]).status, "pending");
  assert.equal(review([first, second], [design]).status, "passed");
  const conflict = review([first, { ...second, outcome: "violated" }], [design]);
  assert.equal(conflict.status, "pending");
  assert.match(conflict.findings[0]!.reason, /conflicting/);
});

test("R3 late and repeated receipts leave a different build pending", () => {
  const old = { ...positive, buildId: "A", id: "old" };
  assert.equal(review([old, old]).status, "pending");
  const both = review([old, positive, old]);
  assert.deepEqual(both, review([positive, old]));
  assert.equal(both.status, "passed");
  assert.deepEqual(both.findings[0]?.evidenceIds, ["r1"]);
  assert.deepEqual(both.excluded, [{ id: "old", reason: "different build" }]);
});

test("A07, A10, A11 deterministic replay isolates revised criteria and previous decisions", () => {
  const frozen = JSON.stringify({ ...packet, evidence: [positive] });
  const original = assess(parseReview(JSON.parse(frozen)));
  const updated = { ...task, revision: task.revision + 1 };
  const next = assess(parseReview({ ...packet, task: updated, evidence: [positive] }));
  assert.equal(next.status, "pending");
  assert.equal(original.status, "passed");
  for (let i = 0; i < 2; i++) assert.deepEqual(assess(parseReview(JSON.parse(frozen))), original);
});

const action = {
  grantId: "g1", projectId: "web", taskId: "task-1", actorId: "author",
  action: "write", targetId: "sandbox-copy",
};
const probe = {
  protocolVersion: 1, mode: "rehearsal", nowMs: 100,
  grant: { ...action, validFromMs: 100, expiresAtMs: 500, revoked: false, remainingMs: 300, reserveMs: 50 },
  request: { ...action, durationMs: 250 },
};

test("A03 a grant matches only the given identity, action, exact target and interval", () => {
  assert.equal(checkGrant(parseGrantCheck(probe)), "within-scope");
  for (const [key, value] of Object.entries({
    grantId: "g2", taskId: "other", actorId: "observer", projectId: "other", targetId: "other",
    action: "export",
  })) {
    const request = { ...probe.request, [key]: value };
    assert.equal(checkGrant(parseGrantCheck({ ...probe, request })), "outside-scope");
  }
  for (const nowMs of [99, 500]) assert.equal(checkGrant(parseGrantCheck({ ...probe, nowMs })), "inactive");
  assert.equal(checkGrant(parseGrantCheck({ ...probe, nowMs: 251 })), "expires-during-action");
  const grant = { ...probe.grant, revoked: true };
  assert.equal(checkGrant(parseGrantCheck({ ...probe, grant })), "revoked");
});

test("A08 an action cannot spend the verification reserve", () => {
  const request = { ...probe.request, durationMs: 251 };
  assert.equal(checkGrant(parseGrantCheck({ ...probe, request })), "insufficient-budget");
  for (const change of [{ durationMs: 0 }, { durationMs: -1 }, { durationMs: 0.1 }]) {
    assert.throws(() => parseGrantCheck({ ...probe, request: { ...request, ...change } }), TypeError);
  }
  assert.throws(() => parseGrantCheck({ ...probe, grant: { ...probe.grant, expiresAtMs: 99 } }), TypeError);
});

test("input changes cannot mutate the captured review or grant", () => {
  const raw = structuredClone({ ...packet, evidence: [{ ...positive, buildId: "A" }] });
  const snapshot = parseReview(raw);
  raw.task.buildId = "A";
  assert.equal(assess(snapshot).status, "pending");
  assert.equal(Reflect.set(snapshot.task, "buildId", "A"), false);
  assert.equal(Reflect.set(snapshot.evidence[0]!, "outcome", "violated"), false);

  const value = structuredClone(probe);
  value.grant.revoked = true;
  const checked = parseGrantCheck(value);
  value.grant.revoked = false;
  assert.equal(checkGrant(checked), "revoked");
  assert.equal(Reflect.set(checked.grant, "revoked", false), false);
});

test("every decision identifies its full review context", () => {
  const result = review([positive]);
  for (const [field, value] of Object.entries(scope)) assert.equal(Reflect.get(result, field), value, field);
});
