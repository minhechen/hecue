import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReview } from "@hecue/contracts";
import { assess, replay } from "@hecue/kernel";
import { makePlan } from "../tools/runtime/plans.ts";
import { report } from "../tools/runtime/report.ts";
import { evidenceFiles, outcomeLines, outcomes } from "../tools/runtime/outcomes.ts";

const plan = makePlan("poster", "sample", "a".repeat(64));
const state = replay([{ type: "planned", plan }]);
const empty = report("", { state, rows: [], sequence: 0, events: [], digest: "" });

function build(attemptId: string, results: string[]): typeof empty.builds[number] {
  const { projectId, taskId, revision, environmentId, request, writerId, criteria } = plan;
  const binding = { projectId, taskId, revision, environmentId, attemptId, candidateId: attemptId, buildId: "b-" + attemptId };
  const review = parseReview({ protocolVersion: 1, mode: plan.mode, task: { ...binding, request, writerId, criteria },
    evidence: results.map((outcome, i) => {
      const { id, method, reviewerIds } = criteria[i]!;
      return { ...binding, id: attemptId + "." + id, sourceId: attemptId + "." + id, criterionId: id,
        method, reviewerId: reviewerIds[0], outcome, detail: "PRIVATE" };
    }) });
  const decision = assess(review);
  return { ...decision, review, artifacts: [], missing: [], historicalStatus: decision.status,
    patch: null, manifest: "", elapsedMs: 1 };
}

const first = build("first", ["violated", "met"]);
const last = build("last", ["met", "met"]);
const measured = { ...empty, phase: "waiting" as const, builds: [first, last] };

test("the evidence action links only eligible files to the correct observation", () => {
  const file = { file: "first/evidence/actual.json", sha256: "f".repeat(64), bytes: 12, sourceId: "first.F1" };
  const artifacts = [file, { ...file, file: "first/change.patch", sourceId: "unrelated" }];
  const build = { ...first, artifacts };
  const records = evidenceFiles({ ...measured, builds: [build, last] });
  assert.deepEqual(records, [{ buildId: first.buildId, criterion: "F1", status: "failed",
    files: [{ file: file.file, sha256: file.sha256 }] }]);
  assert.deepEqual(evidenceFiles({ ...measured, builds: [{ ...build, missing: [file.file] }] }), []);
  assert.deepEqual(evidenceFiles({ ...measured, builds: [{ ...build,
    findings: build.findings.map(f => ({ ...f, evidenceIds: [] })) }] }), []);
});

test("only matching first and latest findings count, with links to eligible evidence", () => {
  const r = { ...measured, builds: [first, build("other", ["met", "violated"]), last] };
  const o = outcomes(r);
  assert.equal(o.comparison, "compared");
  assert.deepEqual(o.improved, ["F1"]);
  assert.deepEqual(o.preserved, ["F2"]);
  assert.deepEqual(o.regressed, []);
  assert.deepEqual(o.pending, ["U1", "V1"]);
  assert.equal(o.status, "pending");
  assert.equal(o.baseline?.buildId, "b-first");
  assert.equal(o.latest?.attemptId, "last");
  assert.deepEqual(o.latest?.evidence.F1, ["last.F1"]);
  assert.equal(o.releaseApproved, false);
  assert.match(o.limits.join(" "), /Synthetic.*Human acceptance/);
  assert.match(outcomeLines(r).join("\n"), /Failed → passed · F1.*Pending · U1, V1/s);
  assert.doesNotMatch(JSON.stringify([o, outcomeLines(r)]), /PRIVATE|poster|original/i);
});

test("a passing check can regress while a previously unmeasured check cannot improve", () => {
  const candidate = build("third", ["violated", "violated", "met"]);
  const r = { ...measured, status: candidate.status, builds: [first, candidate] };
  const o = outcomes(r);
  assert.deepEqual(o.regressed, ["F2"]);
  assert.deepEqual(o.failed, ["F1", "F2"]);
  assert.deepEqual(o.passed, ["U1"]);
  assert.deepEqual(o.improved, []);
  assert.equal(o.status, "failed");
  assert.deepEqual(outcomeLines(r).slice(1), ["Passed → failed · F2", "Failed · F1", "Pending · V1"]);
});

test("no measurement or a baseline alone never implies improvement", () => {
  assert.deepEqual(outcomeLines(empty), []);
  assert.equal(outcomes(empty).latest, null);
  const baseline = { ...measured, builds: [last] };
  assert.equal(outcomes(baseline).comparison, "baseline-only");
  assert.deepEqual(outcomes(baseline).preserved, []);
  assert.match(outcomeLines(baseline).join(" "), /Baseline checks/);
});

test("missing files, scope changes, interrupted work and uncertain judgments suppress comparisons", () => {
  const attempt = { id: "next", kind: "judge" as const, started: 1, limitMs: 10, hypothesis: "", prediction: "" };
  const uncertain = { ...last, quality: { policy: "observe-v1" as const, experience: "clear", acceptance: "sensitive",
    cases: [], needsReview: [], judgment: { operationId: "judge", model: "PRIVATE", buildId: last.buildId,
      attemptId: last.attemptId, inputDigest: "d", uncertain: true, findings: [] } } };
  const cases: [Partial<typeof empty>, string][] = [
    [{ builds: [first, { ...last, missing: ["PRIVATE"] }] }, "missing-evidence"],
    [{ builds: [{ ...first, environmentId: "other" }, last] }, "different-scope"],
    [{ builds: [first, { ...last, revision: 2 }] }, "different-scope"],
    [{ builds: [first, uncertain] }, "inconclusive"],
    [{ suspended: true }, "suspended"], [{ phase: "canceled" }, "canceled"],
    [{ active: attempt }, "running"],
    [{ attempts: [attempt], interruptions: [{ type: "stopped", operationId: "next", elapsedMs: 1, reason: "PRIVATE" }] },
      "interrupted"],
  ];
  for (const [change, expected] of cases) {
    const r = { ...measured, ...change };
    const o = outcomes(r);
    assert.equal(o.comparison, expected);
    assert.deepEqual([...o.improved, ...o.regressed, ...o.preserved], []);
    assert.match(outcomeLines(r).join(" "), /No comparison/);
  }
});
