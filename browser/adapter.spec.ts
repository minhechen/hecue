import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

// Keep the test double inside a disposable Node process. The production adapter
// has no injection flag, and the child has no login, key or Codex binary on PATH.
const exercise = String.raw`
import assert from "node:assert/strict";
import { mock } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const home = process.env.HOME;
const root = join(home, "preferences");
const usage = { inputTokens: 137, outputTokens: 81 };
let calls = 0;
async function proposal({ source, request, signal, timeoutMs, beforeLaunch, onUsage }) {
  assert.match(request, /digest preference/);
  assert.equal(signal.aborted, false);
  assert.ok(timeoutMs > 0 && timeoutMs <= 120000);
  await beforeLaunch();
  const dispatched = await load(root);
  assert.deepEqual(dispatched.state.charges.at(-1), {
    attemptId: dispatched.state.active.id, status: "reserved", usage: null,
  });
  calls++;
  await onUsage(usage);
  // A completed model call can still yield a useless proposal.
  const replacement = calls === 1 ? source : source.replace("digest: saved", "digest: selected");
  return { replacement, usage };
}

mock.module(pathToFileURL(join(process.cwd(), "tools/host/codex.ts")), {
  exports: { planWithCodex: () => assert.fail(), probeCodex: () => ({ supported: true }), proposeWithCodex: proposal, proposeProjectWithCodex: () => assert.fail() },
});
assert.equal((await import("./tools/host/index.ts")).proposeWithCodex, proposal);

const { append, load } = await import("./tools/runtime/journal.ts");
const { report } = await import("./tools/runtime/report.ts");
const { createTask, executeManaged, perform } = await import("./tools/runtime/run.ts");
const writer = { kind: "codex" };
const plan = await createTask(home, "examples/web", "preferences", "settings", "codex", { maxCalls: 2 });
await assert.rejects(perform(root, plan, writer), /approve|grant/i);
const approval = { type: "approved", grant: "settings-edit", expires: Date.now() + 120000 };
await assert.rejects(append(root, plan, approval), /model approval/i);
assert.equal(calls, 0);
assert.equal((await load(root)).sequence, plan.sequence);

const approved = await append(root, plan, { ...approval, model: true });
const baseline = await perform(root, approved, writer);
assert.equal(report(root, baseline).status, "failed");
assert.equal(calls, 0);

await assert.rejects(perform(root, baseline, writer), /no change|unchanged/i);
const stopped = await load(root);
assert.equal(stopped.state.phase, "waiting");
assert.equal(stopped.state.receipts.length, 1);
assert.equal(calls, 1);
assert.deepEqual(stopped.state.charges, [
  { attemptId: stopped.state.attempts.at(-1).id, status: "settled", usage },
]);

const resumed = await append(root, stopped, { type: "resumed", at: Date.now() });
const executed = await executeManaged(root, resumed);
assert.equal(executed.state.phase, "finished");
assert.equal((await executeManaged(root, executed)).sequence, executed.sequence);
const persisted = await load(root);
assert.equal(calls, 2);
assert.deepEqual(persisted.state.charges, [
  ...stopped.state.charges,
  { attemptId: persisted.state.attempts.at(-1).id, status: "settled", usage },
]);
console.log(JSON.stringify(report(root, persisted)));
`;

test("a failed proposal retains its usage before a fresh browser verdict on the retry", async () => {
  const home = mkdtempSync(join(tmpdir(), "hecue-adapter-"));
  try {
    const result = spawnSync(process.execPath, ["--experimental-test-module-mocks", "--input-type=module"], {
      input: exercise, timeout: 45_000, encoding: "utf8",
      env: {
        HOME: home, CODEX_HOME: home, PATH: "/usr/bin:/bin",
        PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ??
          join(homedir(), process.platform === "darwin" ? "Library/Caches" : ".cache", "ms-playwright"),
      },
    });
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report).toMatchObject({ phase: "finished", status: "passed", releaseApproved: false });
    expect(report.meter).toMatchObject({
      calls: 2, settled: 2, unknown: 0, totalTokens: 436, costMicros: null, usageComplete: true,
    });
    expect(report.builds).toHaveLength(2);
    const [original, candidate] = report.builds;
    expect(original.status).toBe("failed");
    expect(candidate).toMatchObject({
      status: "passed", writer: "codex", usage: { inputTokens: 137, outputTokens: 81 }, missing: [],
    });
    expect(candidate.buildId).not.toBe(original.buildId);
    const root = join(home, "preferences");
    const patch = readFileSync(join(root, candidate.patch), "utf8");
    expect(patch).toContain("--- a/index.html\n+++ b/index.html");
    expect(patch).toMatch(/^-.*digest: saved/m);
    expect(patch).toMatch(/^\+.*digest: selected/m);
    const record = join(root, candidate.review.task.attemptId, "evidence/settings-S1-record.json");
    expect(JSON.parse(readFileSync(record, "utf8"))).toMatchObject({
      buildId: candidate.buildId, fresh: "daily", stored: "daily", control: "weekly",
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
