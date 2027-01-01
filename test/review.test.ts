import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parsePlan, parseReview } from "@hecue/contracts";
import { type Artifact } from "@hecue/kernel";
import { manifest } from "../tools/host/workspace.ts";
import { checkReceipt, describe, sha } from "../tools/runtime/evidence.ts";
import { append, load, type History } from "../tools/runtime/journal.ts";
import { makePlan } from "../tools/runtime/plans.ts";
import { report, summary } from "../tools/runtime/report.ts";
import { attachReview, template } from "../tools/runtime/review.ts";

// A synthetic receipt exercises intake separately from the offline Chromium suite.
async function setup(t: TestContext, options: { conflict?: boolean; wrongFile?: boolean; expired?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "hecue-intake-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const build = join(root, "attempt", "build");
  mkdirSync(build, { recursive: true });
  writeFileSync(join(build, "index.html"), "synthetic");
  const fingerprint = manifest(build);
  const initial = makePlan("poster", "test", fingerprint);
  const plan = parsePlan({ ...initial, criteria: initial.criteria.map(rule =>
    options.conflict && rule.id === "V1" ? { ...rule, reviewerIds: ["first", "second"] } : rule) });
  let history = await append(root, undefined, { type: "planned", plan });
  const started = Date.now() - (options.expired ? 600000 : 0);
  history = await append(root, history, { type: "approved", grant: "local", expires: started + 300000 });
  history = await append(root, history, {
    type: "started", grant: "local", paths: [], operation: {
      id: "attempt", kind: "baseline", started, limitMs: 60000,
      hypothesis: "Measure baseline.", prediction: "Both functions work.",
    },
  });
  const binding = {
    projectId: plan.projectId, taskId: plan.taskId, revision: 1, environmentId: plan.environmentId,
    candidateId: "attempt", attemptId: "attempt", buildId: sha("synthetic"),
  };
  const artifacts: Artifact[] = [];
  const evidence = ["F1", "F2"].map(criterionId => {
    const sourceId = "attempt." + criterionId;
    for (const width of [390, 1440]) {
      const directory = `attempt/evidence/poster-${criterionId}-${width}-mock`;
      mkdirSync(join(root, directory), { recursive: true });
      function save(name: string, content: string) {
        const file = directory + "/" + name;
        writeFileSync(join(root, file), content);
        artifacts.push(describe(root, file, sourceId));
      }
      save("trace.zip", "synthetic trace");
      save(criterionId === "F1" ? "result.png" : "failure.png", "synthetic screenshot");
      save("saved-1.svg", options.wrongFile ? "preview" : "original");
      save("record.json", JSON.stringify({
        buildId: binding.buildId, criterionId, viewport: { width }, problems: [],
        manifest: { sha256: sha("original") }, saved: [{ sha256: sha("original") }],
      }));
    }
    return { ...binding, criterionId, id: sourceId, sourceId, method: "artifact",
      reviewerId: "browser", outcome: "met", detail: "Synthetic functional control." };
  });
  const review = parseReview({ mode: "rehearsal", protocolVersion: 1, evidence,
    task: { ...binding, criteria: plan.criteria, writerId: plan.writerId, request: plan.request } });
  history = await append(root, history, { type: "received",
    receipt: { review, artifacts, elapsedMs: 1, patch: null, manifest: fingerprint } });
  return { root, history, reviews: join(root, "attempt/reviews") };
}

function users(history: History) {
  const form = template(history, "U1");
  assert.equal(form.criterionId, "U1");
  return { ...form, sessions: form.sessions.map(({ id }, index) => ({
    id, firstAction: "open-blue", elapsedMs: 60000, outcome: "original",
    assisted: index === 4, wrongSelections: 0,
  })) };
}

function design(history: History, clipped = false) {
  const form = template(history, "V1");
  assert.equal(form.criterionId, "V1");
  return { ...form, referencesAccepted: true, preference: "A",
    dimensions: form.dimensions.map(row => ({
      ...row, cue: row.references[Number(clipped && row.width === 390 && row.dimension === "layout")],
    })) };
}

test("review forms stay blank until filled and cannot override the bound build, actor or method", async t => {
  const { root, history, reviews } = await setup(t);
  assert.throws(() => template(history, "F1"), /assigned/);
  const valid = users(history);
  const visual = design(history);
  const duplicates = valid.sessions.slice();
  duplicates[1] = duplicates[0]!;
  for (const invalid of [
    template(history, "U1"), template(history, "V1"), { ...valid, mode: "live" },
    { ...valid, synthetic: false }, { ...valid, reviewerId: history.state.plan.writerId },
    { ...valid, reviewerId: "other" }, { ...valid, buildId: "stale" }, { ...valid, revision: 2 },
    { ...valid, attemptId: "earlier" }, { ...valid, method: "design-review" },
    { ...valid, outcome: "met" }, { ...valid, sessions: duplicates },
    { ...valid, sessions: valid.sessions.slice(0, 4) }, { ...valid, notes: "free text" },
    { ...visual, referencesAccepted: false }, { ...visual, dimensions: visual.dimensions.slice(0, 3) },
    { ...visual, dimensions: visual.dimensions.map(row => ({ ...row, screenshot: "other.png" })) },
  ]) await assert.rejects(attachReview(root, history, invalid));
  assert.equal(existsSync(reviews), false);
  assert.deepEqual(await load(root), history);
});

test("four unaided completions and two complete layouts pass within the synthetic scope after replay", async t => {
  const { root, history, reviews } = await setup(t);
  const observed = await attachReview(root, history, users(history));
  assert.equal(observed.state.phase, "waiting");
  await assert.rejects(attachReview(root, history, design(history)), /Stale/);
  await assert.rejects(attachReview(root, observed, users(history)), /remaining/);
  const finished = await attachReview(root, observed, design(observed));
  assert.equal(finished.state.phase, "finished");
  assert.deepEqual(await load(root), finished);
  const receipt = finished.state.receipts.at(-1)!;
  assert.equal(checkReceipt(root, receipt).status, "passed");
  assert.equal(readdirSync(reviews).length, 2);
  const [user, visual] = receipt.artifacts.slice(-2);
  assert.deepEqual(JSON.parse(readFileSync(join(root, user!.file), "utf8")), users(history));
  assert.deepEqual(JSON.parse(readFileSync(join(root, visual!.file), "utf8")), design(observed));
  assert.match(summary(report(root, history, true)), /recruit a fresh group/);
  assert.match(summary(report(root, finished, true)), /Preference A/);
  assert.match(receipt.review.evidence.at(-2)!.detail, /4\/5 unaided/);
  assert.match(receipt.review.evidence.at(-1)!.detail, /Preference A/);
  writeFileSync(join(root, user!.file), "changed");
  const rechecked = checkReceipt(root, receipt);
  assert.equal(rechecked.status, "pending");
  assert.deepEqual(rechecked.missing, [user!.file]);
});

test("a mistaken completion fails U1 even at four successes and clipped retry text fails V1", async t => {
  const { root, history } = await setup(t);
  const form = users(history);
  form.sessions[4]!.outcome = "declared-wrong-file";
  const observed = await attachReview(root, history, form);
  const result = await attachReview(root, observed, design(observed, true));
  const receipt = result.state.receipts.at(-1)!;
  assert.deepEqual(checkReceipt(root, receipt).findings.filter(f => f.status === "failed")
    .map(f => f.criterionId), ["U1", "V1"]);
  const details = summary(report(root, result, true));
  assert.match(details, /first action/);
  assert.match(details, /390px layout.*clipped/);
  assert.match(receipt.review.evidence.at(-1)!.detail, /390px layout.*clipped/);
});

test("independent reviewers with conflicting observations keep V1 open", async t => {
  const { root, history } = await setup(t, { conflict: true });
  const first = await attachReview(root, history, design(history));
  assert.equal(template(first, "V1").reviewerId, "second");
  const second = await attachReview(root, first, design(first, true));
  const finding = checkReceipt(root, second.state.receipts.at(-1)!).findings.find(f => f.criterionId === "V1");
  assert.equal(finding?.status, "pending");
  assert.match(finding!.reason, /conflicting/);
  assert.match(summary(report(root, second, true)), /independent adjudication/);
});

test("intake requires verified saved bytes, intact evidence and the current build", async t => {
  const { root, history, reviews } = await setup(t, { wrongFile: true });
  await assert.rejects(attachReview(root, history, users(history)), /F1 verification/);
  writeFileSync(join(root, history.state.receipts[0]!.artifacts[0]!.file), "changed");
  await assert.rejects(attachReview(root, history, design(history)), /unavailable evidence/);
  writeFileSync(join(root, "attempt/build/index.html"), "drift");
  await assert.rejects(attachReview(root, history, users(history)), /Build drift/);
  assert.equal(existsSync(reviews), false);
});

test("expired or withdrawn permission blocks review files before any write", async t => {
  const { root, history, reviews } = await setup(t, { expired: true });
  const submission = users(history);
  await assert.rejects(attachReview(root, history, submission), /expired/);
  const revoked = await append(root, history, { type: "revoked", at: Date.now() });
  await assert.rejects(attachReview(root, revoked, submission), /eligible build/);
  assert.equal(existsSync(reviews), false);
});

test("competing submissions leave only the registered review file", async t => {
  const { root, history, reviews } = await setup(t);
  const results = await Promise.allSettled([
    attachReview(root, history, users(history)), attachReview(root, history, users(history)),
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const latest = await load(root);
  assert.equal(latest.sequence, history.sequence + 1);
  assert.equal(readdirSync(reviews).length, 1);
  assert.deepEqual(checkReceipt(root, latest.state.receipts.at(-1)!).missing, []);
});

test("a review cannot bypass an operator pause or reactivate dispatch", async t => {
  const { root, history } = await setup(t);
  const failed = await attachReview(root, history, design(history, true));
  const paused = await append(root, failed, { type: "paused", at: Date.now() });
  await assert.rejects(attachReview(root, paused, users(failed)), /eligible build/);
  assert.deepEqual(await load(root), paused);
  const resumed = await append(root, paused, { type: "resumed", at: Date.now() });
  assert.equal(resumed.state.phase, "ready");
  assert.equal((await attachReview(root, resumed, users(failed))).state.receipts[0]?.review.evidence.length, 4);
});

test("reauthorization restores a settled verdict without permitting a new dispatch", async t => {
  const { root, history } = await setup(t);
  const first = await attachReview(root, history, users(history));
  const passed = await attachReview(root, first, design(first));
  const revoked = await append(root, passed, { type: "revoked", at: Date.now() });
  const resumed = await append(root, revoked, { type: "resumed", at: Date.now() });
  const renewed = await append(root, resumed, { type: "approved", grant: "renewed", expires: Date.now() + 9000 });
  assert.equal(renewed.state.phase, "finished");
});
