import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReview } from "@hecue/contracts";
import { replay, totals, transition, type Attempt, type Event } from "@hecue/kernel";
import { refinePlan } from "../tools/project/design.ts";
import { projectPlan } from "../tools/project/plan.ts";

const entry = "cli.ts";
const digest = "a".repeat(64);
const request = "Trim CLI titles and preserve spelling and case.";
const mapped = projectPlan("titles", digest, {
  projectId: "titles", request, files: [entry], writable: [entry], share: [entry], checks: [],
}, { maxCalls: 4, includesPlanning: true }, {
  stage: "mapped", entries: [{ path: entry, kind: "node" }], imports: [], external: [], scripts: [],
  omitted: 0, warnings: [], primaryCount: 0, assumptions: [], risks: [], categories: [],
});
function check(category: string, title: string) {
  return { kind: "node", entry, category, expectation: "Print the trimmed title.", args: [title],
    stdin: "", stdout: title.trim() + "\n", stderr: "", exitCode: 0 };
}
const draft = refinePlan(mapped, { blocked: "", writable: [entry], notes: ["Keep the trailing newline."],
  checks: [check("target", "  Title "), check("control", "Mixed")] });
const locked = refinePlan(draft, { blocked: "", notes: ["Check tabs and punctuation."],
  checks: [check("boundary", "\tTitle\t"), check("control", "Title!")] });
const grant = "consent";
const usage = { inputTokens: 12, outputTokens: 5 };
function start(kind: Attempt["kind"], at: number, id = String(kind)): Event {
  return { type: "started", grant, paths: kind === "candidate" ? [entry] : [],
    operation: { id, kind, started: at, limitMs: 500, hypothesis: "Trim titles.", prediction: "Keep the case." } };
}
function metered(operationId: string, at: number, sourceDigest = digest): Event[] {
  return [{ type: "reserved", grant, operationId, at, sourceDigest, inputDigest: digest, hostVersion: "test" },
    { type: "metered", operationId, usage }];
}
const events: Event[] = [
  { type: "planned", plan: mapped }, { type: "approved", grant, expires: 9000, model: true },
  start("design", 1000), ...metered("design", 1010),
  { type: "prepared", operationId: "design", plan: draft, elapsedMs: 20 },
  start("challenge", 2000), ...metered("challenge", 2010),
  { type: "prepared", operationId: "challenge", plan: locked, elapsedMs: 20 },
  start("baseline", 3000),
];

function receive(attemptId: string, failures: string[]): Event {
  const baseline = attemptId === "baseline";
  const { taskId, projectId, revision, environmentId, criteria, writerId } = locked;
  const buildId = baseline ? digest : (attemptId === "repair" ? "b" : "c").repeat(64);
  const binding = { taskId, projectId, revision, environmentId, attemptId, candidateId: attemptId, buildId };
  const review = parseReview({
    protocolVersion: 1, mode: "project", task: { ...binding, request, criteria, writerId },
    evidence: criteria.map(({ id, reviewerIds }) => ({
      ...binding, criterionId: id, reviewerId: reviewerIds[0], method: "artifact",
      id: attemptId + "." + id, sourceId: attemptId + "." + id,
      outcome: failures.includes(id) ? "violated" : "met", detail: "Measured output.",
    })),
  });
  return { type: "received", receipt: { review, artifacts: [], elapsedMs: 20, manifest: buildId,
    patch: baseline ? null : attemptId + "/change.patch", writer: baseline ? "none" : "codex", usage: baseline ? null : usage } };
}

test("an invalid preservation assumption blocks repairs after replay, resume and revocation", () => {
  for (const failures of [["primary-2"], ["primary-1", "additional-2"]]) {
    const receipt = receive("baseline", failures);
    const state = replay([...events, receipt]);
    assert.equal(state.phase, "waiting");
    assert.match(state.controlDiscrepancy!, /Baseline control failed/);
    assert.match(state.controlDiscrepancy!, new RegExp(failures.at(-1)!));
    assert.equal(state.builds, 0);
    assert.equal(totals(state.charges).calls, 2);
    assert.equal(transition(state, receipt), state);
    for (const current of [state, transition(state, { type: "revoked", at: 3100 })]) {
      assert.throws(() => transition(current, start("candidate", 4000)), /Baseline control failed/);
      assert.throws(() => transition(current, { type: "resumed", at: 10000 }), /Baseline control failed/);
    }
  }
});

test("a candidate regression remains repairable when its control passed on the baseline", () => {
  const first = [...events, receive("baseline", ["primary-1"]),
    start("candidate", 4000, "repair"), ...metered("repair", 4010), receive("repair", ["primary-2"])];
  const failed = replay(first);
  assert.equal(failed.phase, "ready");
  assert.equal(failed.controlDiscrepancy, undefined);
  const done = replay([...first, start("candidate", 5000, "retry"),
    ...metered("retry", 5010, "b".repeat(64)), receive("retry", [])]);
  assert.equal(done.phase, "finished");
  assert.equal(totals(done.charges).calls, 4);
});
