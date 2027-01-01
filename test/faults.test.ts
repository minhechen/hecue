import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { parseReview } from "@hecue/contracts";
import type { Receipt } from "@hecue/kernel";
import { freezePatch, snapshot } from "../tools/host/index.ts";
import { checkReceipt, describe, sha } from "../tools/runtime/evidence.ts";
import { append, load, type History } from "../tools/runtime/journal.ts";
import { createTask, recover } from "../tools/runtime/run.ts";
import { report, summary } from "../tools/runtime/report.ts";

// Construct an interrupted run with synthetic evidence. No writer or browser runs during recovery.
async function interrupted(t: TestContext, fail = false) {
  const home = mkdtempSync(join(tmpdir(), "hecue-interrupted-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "sample");
  const planned = await createTask(home, "examples/web", "sample", "settings");
  const ready = await append(root, planned, { type: "approved", grant: "synthetic", expires: Date.now() + 60000 });
  return capture(root, ready, fail);
}

async function capture(root: string, ready: History, fail = false) {
  const plan = ready.state.plan;
  const candidate = ready.state.receipts.length > 0;
  const id = randomUUID();
  const running = await append(root, ready, {
    type: "started", grant: "synthetic", paths: candidate ? ["index.html"] : [],
    operation: { id, kind: candidate ? "candidate" : "baseline", started: Date.now(), limitMs: 30000,
      hypothesis: "The page needs a change.", prediction: "Both observations should pass." },
  });
  const dir = join(root, id);
  mkdirSync(join(dir, "evidence"), { recursive: true });
  const input = join(root, "input");
  const work = join(dir, "build");
  let manifest = snapshot(input, work);
  const build = join(dir, "build", "index.html");
  const patch = candidate ? id + "/change.patch" : null;
  if (patch) {
    writeFileSync(build, readFileSync(build, "utf8").replace("digest: saved", "digest: selected"));
    manifest = freezePatch(input, work, plan.writable, join(root, patch));
  }
  const binding = {
    taskId: plan.taskId, projectId: plan.projectId, revision: plan.revision, candidateId: id,
    buildId: sha(readFileSync(build)), attemptId: id, environmentId: plan.environmentId,
  };
  const evidence = plan.criteria.map(rule => ({
    ...binding, id: id + "." + rule.id, sourceId: id + "." + rule.id, criterionId: rule.id,
    method: "artifact", reviewerId: "browser", outcome: fail ? "violated" : "met", detail: "Synthetic recovery control.",
  }));
  const artifacts = evidence.map(item => {
    const file = id + "/evidence/" + item.criterionId + ".json";
    writeFileSync(join(root, file), JSON.stringify(item));
    return describe(root, file, item.sourceId);
  });
  if (patch) artifacts.unshift(describe(root, patch));
  const receipt: Receipt = {
    elapsedMs: 42, patch, manifest, artifacts, writer: patch ? "fixture" : "none", usage: null,
    review: parseReview({ mode: "rehearsal", protocolVersion: 1, evidence,
      task: { ...binding, request: plan.request, writerId: plan.writerId, criteria: plan.criteria } }),
  };
  const record = join(dir, "receipt.json");
  const save = () => writeFileSync(record, JSON.stringify(receipt));
  return { root, running, receipt, build, record, save };
}

test("R4/R7 recovery ignores orphan evidence, holds a torn receipt and charges the intact receipt once", async t => {
  const { root, running, record, save } = await interrupted(t);
  await assert.rejects(recover(root, await load(root)), /unknown/i);
  writeFileSync(record, '{"review":');
  await assert.rejects(recover(root, await load(root)));
  assert.deepEqual(await load(root), running);
  save();
  const settled = await recover(root, await load(root));
  assert.equal(settled.sequence, running.sequence + 1);
  assert.equal(settled.state.active, null);
  assert.equal(settled.state.spentMs, 42);
  assert.equal(settled.state.phase, "finished");
  for (let i = 0; i < 2; i++) assert.deepEqual(await recover(root, await load(root)), settled);
});

test("R5 a durable receipt arriving after cancellation settles the charge without reopening dispatch", async t => {
  const { root, running, save } = await interrupted(t);
  await append(root, running, { type: "canceled", at: Date.now() });
  save();
  const closed = await recover(root, await load(root));
  assert.equal(closed.state.phase, "canceled");
  assert.equal(closed.state.spentMs, 42);
  assert.equal(closed.state.active, null);
  assert.deepEqual(await recover(root, await load(root)), closed);
});

test("R3 recover delayed evidence twice while the next build runs, then finish the next build independently", async t => {
  const base = await interrupted(t, true);
  base.save();
  const { root } = base;
  const a = await capture(root, await recover(root, base.running));
  const id = a.receipt.review.task.attemptId;
  const stopped = await append(root, a.running,
    { type: "stopped", operationId: id, elapsedMs: 120, reason: "Interrupted after collection" });
  const resumed = await append(root, stopped, { type: "resumed", at: Date.now() });
  const b = await capture(root, resumed, true);
  await assert.rejects(recover(root, b.running, "another"), /Unknown recovery/);
  await assert.rejects(recover(root, b.running, id), /unknown/i);
  a.save();
  const path = join(root, a.receipt.artifacts[1]!.file);
  const bytes = readFileSync(path);
  writeFileSync(path, "{}");
  await assert.rejects(recover(root, b.running, id), /evidence/);
  writeFileSync(path, bytes);
  const settled = await recover(root, b.running, id);
  assert.equal(settled.sequence, b.running.sequence + 1);
  assert.equal(settled.state.active, b.running.state.active);
  assert.equal(settled.state.receipts, b.running.state.receipts);
  assert.equal(settled.state.spentMs, 162);
  assert.equal(await recover(root, settled, id), settled);
  writeFileSync(a.record, JSON.stringify({ ...a.receipt, elapsedMs: 41 }));
  await assert.rejects(recover(root, settled, id), /Conflicting/);
  a.save();
  b.save();
  const done = await recover(root, settled);
  const data = report(root, done);
  assert.equal(data.lateReceipts?.length, 1);
  assert.deepEqual(data.lateReceipts[0]?.artifacts, a.receipt.artifacts);
  assert.equal(data.lateReceipts[0]?.attemptId, id);
  assert.match(summary(data), /Late receipt for stopped attempt/);
  assert.equal(data.builds.length, 2);
  assert.equal(data.builds.at(-1)?.attemptId, b.receipt.review.task.attemptId);
  assert.equal(data.status, "failed");
  assert.equal(data.cost.spentMs, 204);
  assert.equal(data.cost.candidateCount, 2);
  for (let i = 0; i < 2; i++) {
    const replayed = await load(root);
    assert.deepEqual(replayed, done);
    assert.deepEqual(report(root, replayed), data);
  }
  unlinkSync(path);
  const after = report(root, done);
  assert.deepEqual(after.lateReceipts?.[0]?.missing, [a.receipt.artifacts[1]!.file]);
  assert.deepEqual(after.builds, data.builds);
});

test("R2/R7 build drift and missing evidence prevent reconciliation until the exact originals return", async t => {
  const { root, running, receipt, build, save } = await interrupted(t);
  save();
  for (const file of [build, join(root, receipt.artifacts[0]!.file)]) {
    const bytes = readFileSync(file);
    writeFileSync(file, Buffer.alloc(bytes.length, 32));
    await assert.rejects(recover(root, await load(root)), /evidence|drift|build/i);
    assert.deepEqual(await load(root), running);
    writeFileSync(file, bytes);
  }
  const first = join(root, receipt.artifacts[0]!.file);
  const original = readFileSync(first);
  unlinkSync(first);
  await assert.rejects(recover(root, running), /evidence/i);
  writeFileSync(first, original);
  assert.equal((await recover(root, await load(root))).state.phase, "finished");
});

test("R7 a deleted or changed source reopens only its check while the original decision survives replay", async t => {
  const { root, receipt, save } = await interrupted(t);
  save();
  const closed = await recover(root, await load(root));
  const first = receipt.artifacts[0]!.file;
  const original = readFileSync(join(root, first));
  unlinkSync(join(root, first));
  for (const changed of [false, true]) {
    if (changed) writeFileSync(join(root, first), Buffer.alloc(original.length, 32));
    const current = await load(root);
    assert.deepEqual(current, closed);
    const result = checkReceipt(root, current.state.receipts[0]!);
    assert.equal(result.historicalStatus, "passed");
    assert.equal(result.status, "pending");
    assert.deepEqual(result.missing, [first]);
    assert.deepEqual(result.findings.map(item => item.status), ["pending", "passed"]);
  }
  writeFileSync(join(root, first), original);
  assert.equal(checkReceipt(root, closed.state.receipts[0]!).status, "passed");
});

test("R7 SQLITE_FULL rolls back the entire receipt registration and a retry settles exactly once", async t => {
  const { root, running, save } = await interrupted(t);
  save();
  const db = new DatabaseSync(join(root, "state.sqlite"));
  try {
    // Exhaust a disposable table's row IDs to trigger SQLite's native SQLITE_FULL
    // during registration, without consuming any significant disk space.
    db.exec(`
      CREATE TABLE exhausted(id INTEGER PRIMARY KEY AUTOINCREMENT);
      INSERT INTO exhausted VALUES(9223372036854775807);
      CREATE TRIGGER full_storage AFTER INSERT ON events BEGIN
        INSERT INTO exhausted VALUES(NULL);
      END;
    `);
    await assert.rejects(recover(root, running), /database or disk is full/i);
    assert.deepEqual(await load(root), running);
    db.exec("DROP TRIGGER full_storage");
    const retried = await recover(root, await load(root));
    assert.equal(retried.sequence, running.sequence + 1);
    assert.equal(retried.state.receipts.length, 1);
    assert.equal(retried.state.spentMs, 42);
    assert.deepEqual(await recover(root, await load(root)), retried);
  } finally {
    db.close();
  }
});

test("R2/R6/A05 recovery rejects stale identities, missing source links, changed input and late results", async t => {
  const { root, running, receipt, record, save } = await interrupted(t);
  const { review, artifacts } = receipt;
  const wrong = { ...review, task: { ...review.task, candidateId: "another" } };
  for (const modification of [
    { review: wrong }, { artifacts: artifacts.slice(1) }, { artifacts: [...artifacts, artifacts[0]] },
    { elapsedMs: running.state.active!.limitMs + 1 },
  ]) {
    writeFileSync(record, JSON.stringify({ ...receipt, ...modification }));
    await assert.rejects(recover(root, running), /evidence|dispatch|time limit/i);
  }
  save();
  writeFileSync(join(root, "input", "index.html"), "changed after dispatch");
  await assert.rejects(recover(root, running), /evidence|drift/i);
  assert.deepEqual(await load(root), running);
});

test("R2/R4 recovery needs the registered candidate patch and its exact bytes", async t => {
  const baseline = await interrupted(t, true);
  baseline.save();
  const ready = await recover(baseline.root, baseline.running);
  const { root, running, receipt, record, save } = await capture(baseline.root, ready);
  const { patch, artifacts } = receipt;
  assert.ok(patch);
  writeFileSync(record, JSON.stringify({ ...receipt, artifacts: artifacts.filter(item => item.file !== patch) }));
  await assert.rejects(recover(root, running), /evidence|patch/i);
  save();
  const path = join(root, patch);
  const bytes = readFileSync(path);
  writeFileSync(path, "incomplete patch");
  await assert.rejects(recover(root, running), /evidence|patch/i);
  assert.deepEqual(await load(root), running);
  writeFileSync(path, bytes);
  const settled = await recover(root, running);
  assert.equal(settled.state.builds, 1);
  assert.equal(settled.state.phase, "finished");
  assert.equal(settled.state.spentMs, 84);
  unlinkSync(path);
  const result = checkReceipt(root, settled.state.receipts.at(-1)!);
  assert.deepEqual(result.missing, [patch]);
  assert.deepEqual(result.findings.map(item => item.status), ["pending", "pending"]);
  assert.equal(result.historicalStatus, "passed");
});
