import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseReview } from "@hecue/contracts";
import { transition, type Event } from "@hecue/kernel";
import { snapshot } from "../tools/host/workspace.ts";
import { createProject } from "../tools/project/plan.ts";
import { append, load } from "../tools/runtime/journal.ts";
import { canRestore, restoreMissing } from "../tools/runtime/remeasure.ts";
import { describe } from "../tools/runtime/evidence.ts";

// No child process runs here. Use real project approvals and a seeded receipt
// to exercise admission, grant changes, time accounting and replay rules.
async function recorded(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hecue-restore-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "demo");
  writeFileSync(join(home, "index.js"), "console.log(1)");
  const planned = await createProject(home, "demo", home, {
    projectId: "example", files: ["index.js"], writable: ["index.js"], share: [], request: "Print one.",
    checks: [{ id: "one", kind: "node", expectation: "One line containing 1.", entry: "index.js",
      args: [], stdin: "", stdout: "1\n", stderr: "", exitCode: 0 }],
  });
  const now = Date.now();
  const ready = await append(root, planned, { type: "approved", grant: "grant", expires: now + 60000 });
  const running = await append(root, ready, { type: "started", grant: "grant", paths: [],
    operation: { id: "base", kind: "baseline", started: now, limitMs: 500, hypothesis: "", prediction: "" } });
  const { plan } = ready.state;
  const proof = join(root, "base", "evidence");
  mkdirSync(proof, { recursive: true });
  const buildId = snapshot(join(root, "input"), join(root, "base", "build"));
  const fields = { attemptId: "base", candidateId: "base", buildId, taskId: plan.taskId,
    projectId: plan.projectId, revision: plan.revision, environmentId: plan.environmentId };
  const observations = plan.criteria.map(rule => {
    const sourceId = "base." + rule.id;
    writeFileSync(join(proof, rule.id + ".json"), "{}");
    return { ...fields, id: sourceId, sourceId, method: "artifact", criterionId: rule.id,
      reviewerId: rule.reviewerIds[0], outcome: "met", detail: "Recorded result." };
  });
  const artifacts = observations.map(o => describe(root, "base/evidence/" + o.criterionId + ".json", o.sourceId));
  const review = parseReview({ protocolVersion: 1, mode: "project", evidence: observations,
    task: { ...fields, criteria: plan.criteria, request: plan.request, writerId: plan.writerId } });
  const history = await append(root, running, { type: "received",
    receipt: { writer: "none", elapsedMs: 42, patch: null, artifacts, review, manifest: buildId } });
  const item = artifacts[0]!;
  const event: Extract<Event, { type: "remeasured" }> = {
    type: "remeasured", revision: 1, grant: "grant", started: now + 1000, elapsedMs: 500, matched: true,
    attempts: [{ attemptId: "base", buildId, artifacts: [item] }],
  };
  return { root, history, event, item, proof };
}

test("remeasurement is bounded, bound to the recorded artifact, and cannot alter the original decision", async t => {
  const { root, history, event, item } = await recorded(t);
  const { state } = history;
  const original = event.attempts[0]!;
  for (const patch of [
    { grant: "stale" }, { revision: 2 }, { started: state.grant!.expires }, { elapsedMs: -1 },
    { attempts: [] }, { attempts: [original, original] }, { attempts: [{ ...original, attemptId: "other" }] },
    { attempts: [{ ...original, buildId: "f".repeat(64) }] },
    ...[[], [item, item], [{ ...item, file: "base/change.patch" }], [{ ...item, sha256: "f".repeat(64) }],
      [{ ...item, sourceId: "base.outcome-review" }]].map(artifacts => ({ attempts: [{ ...original, artifacts }] })),
  ]) assert.throws(() => transition(state, { ...event, ...patch }));
  for (const patch of [
    { spentMs: state.plan.budget.totalMs - state.plan.budget.reserveMs - 10 },
    { suspended: true }, { controlDiscrepancy: "Hold" }, { active: state.attempts[0]! },
    { charges: [{ attemptId: "prior", status: "unknown" as const, usage: null }] },
  ]) assert.throws(() => transition({ ...state, ...patch }, event));
  for (const matched of [false, true]) {
    const next = transition(state, { ...event, matched });
    assert.equal(next.spentMs, state.spentMs + 500);
    assert.equal(next.receipts, state.receipts);
    assert.equal(next.attempts, state.attempts);
    assert.equal(next.charges, state.charges);
    assert.throws(() => transition(next, event), /at most once/);
  }
  const updated = await append(root, history, event);
  assert.deepEqual(await load(root), updated);
});

test("missing evidence recovery rejects changed files, switched directories, stale grants and drift", async t => {
  const { root, history, proof, item } = await recorded(t);
  const { state } = history;
  const file = join(root, item.file);
  assert.equal(canRestore(root, state), false);
  writeFileSync(file, "different");
  assert.equal(await restoreMissing(root, history), history);
  rmSync(file);
  assert.equal(canRestore(root, state), true);
  const canceled = transition(state, { type: "canceled", at: Date.now() });
  assert.equal(canRestore(root, canceled), false);
  assert.equal(canRestore(root, { ...state, grant: { id: "grant", expires: Date.now() } }), false);
  assert.equal(canRestore(root, { ...state, spentMs: state.plan.budget.totalMs - state.plan.budget.reserveMs }), false);
  symlinkSync(join(root, "absent"), file);
  assert.equal(canRestore(root, state), false);
  rmSync(file);
  renameSync(proof, proof + "-previous");
  symlinkSync(proof + "-previous", proof, "dir");
  assert.equal(canRestore(root, state), false);
  rmSync(proof);
  renameSync(proof + "-previous", proof);
  assert.equal(canRestore(root, state), true);
  writeFileSync(join(root, "base", "build", "index.js"), "console.log(2)");
  assert.equal(await restoreMissing(root, history), history);
  assert.deepEqual(await load(root), history);
});
