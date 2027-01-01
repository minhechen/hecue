import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createIntent, createProject } from "../tools/project/plan.ts";
import { cost } from "../tools/runtime/cost.ts";
import { append, load } from "../tools/runtime/journal.ts";
import { perform } from "../tools/runtime/run.ts";

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "hecue-cost-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "tasks"), path = join(base, "cost.json"), source = join(base, "source");
  mkdirSync(source);
  writeFileSync(join(source, "one.js"), "console.log(process.argv[2])");
  async function template(...ids: string[]) {
    const data = await cost(home, ["template", ...ids]);
    assert.ok(Array.isArray(data.tasks));
    return data.tasks.map(row => ({ ...row, computeMicros: 0, directMicros: 0, humanMicros: 0 }));
  }
  async function check(tasks: unknown[], maxPerSuccessMicros: number | null = 10) {
    writeFileSync(path, JSON.stringify({ protocolVersion: 1, currency: "USD", maxPerSuccessMicros, tasks }));
    const data = await cost(home, [path]);
    assert.ok("status" in data);
    return data;
  }
  return { home, source, path, check, template };
}

async function verified(home: string, source: string, id: string) {
  const h = await createProject(home, id, source, {
    projectId: "example", files: ["one.js"], writable: ["one.js"], share: [], request: "Echo the argument.",
    checks: [{ id: "one", kind: "node", expectation: "One line containing 1.", entry: "one.js",
      args: ["1"], stdin: "", stdout: "1\n", stderr: "", exitCode: 0 }],
  });
  const root = join(home, id);
  const approved = await append(root, h, { type: "approved", grant: "grant", expires: Date.now() + 60000 });
  const done = await perform(root, approved);
  assert.equal(done.state.phase, "finished");
  return done.state.receipts.at(-1)!.review.task.buildId;
}

// Register a synthetic model interruption using the real journal. Never launch a model.
async function stopped(home: string, source: string, id: string, mode: "settled" | "unknown" | "void", limit?: number) {
  const root = join(home, id), operationId = "attempt-" + id;
  const planned = await createIntent(home, id, source, "Update one.js to trim its argument.",
    { includesPlanning: true, maxCalls: 3, ...(limit && { allocation: { currency: "USD", limitMicros: limit,
      writerMicros: 3, reviewerMicros: 4, overheadMicros: 1 } }) });
  const digest = planned.state.plan.inputDigest;
  const grant = "grant";
  let h = await append(root, planned, { type: "approved", model: true, grant, expires: 60000 });
  h = await append(root, h, { type: "started", grant, paths: [], operation: { kind: "design",
    id: operationId, started: 500, limitMs: 3000, hypothesis: "Plan", prediction: "Trim." } });
  h = await append(root, h, { type: "reserved", grant, operationId, at: 501, sourceDigest: digest,
    inputDigest: digest, hostVersion: "exercise" });
  if (mode === "settled") h = await append(root, h, { type: "metered", operationId,
    usage: { inputTokens: 5, cachedInputTokens: 3, outputTokens: 10 } });
  if (mode === "void") h = await append(root, h, { type: "unlaunched", operationId });
  return append(root, h, { type: "stopped", operationId, reason: "Interrupted", elapsedMs: 567 });
}

test("external acceptance is pinned, includes unsuccessful work and checks the exact inclusive ceiling", async t => {
  const { home, source, template, check } = fixture(t);
  const first = await verified(home, source, "first");
  const second = await verified(home, source, "second");
  await stopped(home, source, "broken", "settled");
  const entries = await template("first", "second", "broken");
  const paid = { ...entries[2]!, computeMicros: 2, humanMicros: 5, directMicros: 3,
    launches: [{ attemptId: "attempt-broken", feeMicros: 11 }] };
  const a = { ...entries[0], acceptedBuildId: first }, b = { ...entries[1], acceptedBuildId: second };
  const none = await check([entries[0], entries[1], paid]);
  assert.equal(none.status, "pending");
  assert.equal(none.perSuccessMicros, null);
  assert.equal(none.accepted, 0);
  const r = await check([a, b, paid]);
  assert.equal(r.knownTokens, 15);
  assert.equal(r.status, "failed");
  assert.equal(r.calls, 1);
  assert.equal(r.totalMicros, 21);
  assert.equal(r.perSuccessMicros, 11);
  const exact = await check([a, b, { ...paid, directMicros: 2 }]);
  assert.equal(exact.status, "passed");
  assert.equal(exact.releaseApproved, false);
  assert.equal((await check([a, b, paid], null)).status, "pending");
  assert.equal((await check([a, b, entries[2]])).totalMicros, null);
  assert.equal((await check([a, { ...b, directMicros: null }])).status, "pending");
  assert.equal((await check([a], 0)).status, "passed");
  await assert.rejects(check([{ ...a, acceptedBuildId: "other" }]), /verified project build/);
  await assert.rejects(check([{ ...paid, acceptedBuildId: first }]), /verified project build/);
  writeFileSync(join(home, "first", "input", "one.js"), "console.log(2)");
  await assert.rejects(check([a]), /verified project build/);
});

test("reported fees remain separate from internal allocations and --check returns JSON and fails closed", async t => {
  const { home, source, path, template, check } = fixture(t);
  const build = await verified(home, source, "delivered");
  await stopped(home, source, "limited", "settled", 12);
  const [accepted, trial] = await template("delivered", "limited");
  const a = { ...accepted, acceptedBuildId: build };
  const b = { ...trial, launches: [{ attemptId: "attempt-limited", feeMicros: 10 }], computeMicros: 2 };
  function cli(status: string, code: number) {
    const p = spawnSync(process.execPath, ["tools/cli.ts", "cost", path, "--check"],
      { encoding: "utf8", env: { HECUE_HOME: home }, timeout: 20000 });
    assert.equal(p.status, code, p.stderr);
    assert.equal(JSON.parse(p.stdout).status, status);
  }
  const exact = await check([a, b], 40);
  assert.equal(exact.totalMicros, 12);
  assert.deepEqual(exact.overBudgetRows, []);
  cli("passed", 0);
  const over = await check([a, { ...b, directMicros: 1 }], 40);
  assert.equal(over.perSuccessMicros, 13);
  assert.deepEqual(over.overBudgetRows, [2]);
  cli("failed", 2);
  const partial = await check([a, trial], 40);
  assert.equal(partial.knownMicros, 0);
  assert.equal(partial.totalMicros, null);
  cli("pending", 2);
  const mixed = await check([a, { ...b, directMicros: 1, humanMicros: null }], 40);
  assert.equal(mixed.status, "failed");
  assert.equal(mixed.knownMicros, 13);
  assert.equal(mixed.totalMicros, null);
});

test("unknown usage stays unresolved even at zero price, and a late receipt invalidates the old cost record", async t => {
  const { home, source, template, check } = fixture(t);
  const h = await stopped(home, source, "stopped", "unknown");
  await stopped(home, source, "never", "void");
  const entries = await template("stopped", "never");
  assert.deepEqual(entries[1]!.launches, []);
  const row = { ...entries[0], launches: [{ attemptId: "attempt-stopped", feeMicros: 0 }] };
  const r = await check([row, entries[1]]);
  assert.equal(r.calls, 1);
  assert.equal(r.unresolved, 1);
  assert.equal(r.totalMicros, null);
  assert.equal((await load(join(home, "stopped"))).digest, h.digest);
  await append(join(home, "stopped"), h, { type: "metered", operationId: "attempt-stopped",
    usage: { inputTokens: 1, outputTokens: 5 } });
  await assert.rejects(check([row]), /Stale/);
});

test("invalid cost records cannot skip, duplicate, redirect or round a charge", async t => {
  const { home, source, template, check } = fixture(t);
  await stopped(home, source, "work", "settled");
  const [item] = await template("work");
  await assert.rejects(check([item, item]), /Duplicate cost task/);
  await assert.rejects(check([{ ...item, launches: [] }]), /every non-void launch/);
  await assert.rejects(check([{ ...item, launches: [{ attemptId: "wrong", feeMicros: 5 }] }]), /Unknown or duplicate/);
  for (const n of [-1, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(check([{ ...item, directMicros: n }]), /whole USD micros/);
  }
  await assert.rejects(check([{ ...item, computeMicros: 1, directMicros: Number.MAX_SAFE_INTEGER }]), /safe integer/);
  await assert.rejects(check([{ ...item, costMicros: 99 }]), /Unexpected cost fields/);
  await assert.rejects(template("../work"), /Invalid task ID/);
  await assert.rejects(template("unknown"), /Invalid cost task directory/);
  symlinkSync(join(home, "work"), join(home, "link"));
  await assert.rejects(template("link"), /Invalid cost task directory/);
});
