// Explicit native exercise. It runs no remote model and touches only a temporary project.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { compareHostSample } from "./host/compatibility.ts";
import { localVersion, probeLocal } from "./host/local.ts";
import { load } from "./runtime/journal.ts";
import { readReport } from "./sdk.ts";

const host = await probeLocal();
assert.equal(host.supported, true, host.reason);
const temp = mkdtempSync(join(tmpdir(), "hecue-local-check-"));
const tasks = join(temp, "tasks");
const project = join(temp, "source");
const recipe = join(temp, "spec.json");
const cli = join(import.meta.dirname, "cli.ts");
const env = { HECUE_HOME: tasks, HOME: temp, PATH: "/usr/bin:/bin",
  HECUE_LLAMA_HOME: process.env.HECUE_LLAMA_HOME, NODE_COMPILE_CACHE: join(temp, "compile") };
function run(args: string[], reject?: RegExp) {
  const result = spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8", timeout: 180000 });
  assert.equal(result.status, reject ? 1 : 0, result.error?.message ?? result.stderr);
  if (reject) return assert.match(result.stderr, reject);
  return JSON.parse(result.stdout);
}

async function interrupt(id: string) {
  const proc = spawn(process.execPath, [cli, "repair", id], { env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  proc.stderr.on("data", chunk => { stderr += chunk; });
  const closed = new Promise(resolve => proc.once("close", resolve));
  try {
    const until = Date.now() + 45000;
    for (;;) {
      const { state } = await load(join(tasks, id));
      if (state.charges.at(-1)?.status === "reserved") break;
      assert.ok(proc.exitCode === null && Date.now() < until, stderr || "No dispatch observed");
      await delay(40);
    }
    await delay(150);
    assert.ok(proc.kill("SIGINT"));
    assert.equal(await closed, 1);
    assert.match(stderr, /Host canceled/);
  } finally {
    if (proc.exitCode === null && !proc.signalCode) proc.kill("SIGTERM");
    await closed;
  }
}

// Exercise an actual framework module. The original line never enters the
// writer request. Only the restored result is compared to the known source.
function checkListGuard() {
  const id = "repair-list";
  const entry = "packages/contracts/src/list.ts";
  const original = readFileSync(join(import.meta.dirname, "..", entry), "utf8");
  const guard = "  if (rows.length > 512) return false;\n";
  assert.equal(original.split(guard).length, 2, "Update the list regression site");
  const baseline = original.replace(guard, "");
  const source = join(temp, "list", entry);
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, baseline);
  const line = original.split(guard)[0]!.split("\n").length;
  writeFileSync(recipe, JSON.stringify({
    projectId: "hecue", files: [entry], share: [entry], writable: [entry],
    request: "Insert a guard before line " + line + ". Return false when rows.length is greater than 512.",
    build: { entry, output: "compiled/list.mjs", platform: "node", format: "esm" },
    checks: [513, 512, 2].map(n => ({
      id: "rows-" + n, kind: "module", entry: "compiled/list.mjs", exportName: "validListText",
      expectation: "Apply the browser observation bound to " + n + " rows.",
      arguments: JSON.stringify([Array(n).fill("entry").join("\n")]), result: String(n <= 512), preserveArguments: true,
    })),
  }));
  run(["project", id, join(temp, "list"), recipe, "local", "1"]);
  run(["approve", id, "--use-local"]);
  const result = run(["execute", id]);
  assert.deepEqual(readReport(result).builds.map(b => b.status), ["failed", "passed"]);
  assert.equal(result.meter.calls, 1);
  assert.equal(result.meter.usageComplete, true);
  const receipt = run(["deliver", id, join(temp, "list-delivery"), "--approve"]);
  assert.equal(receipt.modelCalls, 0);
  assert.equal(receipt.releaseApproved, false);
  assert.equal(readFileSync(join(receipt.restored, entry), "utf8"), original);
  assert.equal(readFileSync(source, "utf8"), baseline);
  return { buildId: receipt.buildId, measured: result.meter.charges };
}

try {
  mkdirSync(project);
  const original = "export function add(a, b) {\n  return a - b;\n}\n";
  writeFileSync(join(project, "add.mjs"), original);
  writeFileSync(join(project, "cli.mjs"), 'import { add } from "./add.mjs";\n' +
    'console.log(add(Number(process.argv[2]), Number(process.argv[3])));\n');
  writeFileSync(recipe, JSON.stringify({
    projectId: "arith", request: "Fix add in add.mjs to return the sum of two numbers. Preserve the named export.",
    files: ["cli.mjs", "add.mjs"], share: ["add.mjs"], writable: ["add.mjs"],
    checks: [
      ["add", "8", "9", "17", "Add two positive integers."],
      ["negative", "2.5", "-8", "-5.5", "Support signed decimals."],
      ["control", "10", "0", "10", "Adding zero preserves a value."],
    ].map(([id, left, right, answer, expectation]) => ({ kind: "node", id, entry: "cli.mjs", args: [left, right],
      stdin: "", stdout: answer + "\n", stderr: "", exitCode: 0, expectation })),
  }));
  const allocation = join(temp, "allocation.json");
  for (const id of ["repair-sum", "interrupted", "short"]) {
    writeFileSync(allocation, JSON.stringify({ currency: "USD", overheadMicros: 10, writerMicros: 90,
      reviewerMicros: 50, limitMicros: id === "short" ? 99 : 100 }));
    const plan = run(["project", id, project, recipe, "local", "2", "--allocation", allocation]);
    assert.equal(plan.plan.modelLimit.hostVersion, localVersion);
    run(["approve", id, "--send-project"], /approval/);
    run(["approve", id, "--use-local"]);
  }
  // The plan owns the snapshot. Subsequent file changes cannot increase the grant.
  writeFileSync(allocation, "{}");
  const refused = run(["execute", "short"]);
  assert.equal(refused.builds[0].status, "failed");
  assert.equal(refused.meter.calls, 0);
  assert.equal(run(["dispatch", "short"]).decision.reason, "allocation-limit");
  run(["repair", "short"], /allocation/);
  assert.deepEqual(run(["replay", "short"]), refused);
  const result = run(["execute", "repair-sum"]);
  assert.deepEqual(readReport(result).builds.map(b => b.status), ["failed", "passed"]);
  assert.equal(result.meter.calls, 1);
  assert.equal(result.meter.usageComplete, true);
  assert.equal(result.meter.providerFeeMicros, 0);
  assert.equal(result.meter.allocation.remainingMicros, 0);
  assert.equal(result.meter.allocation.committedMicros, 100);
  assert.equal(result.meter.costMicros, null);
  assert.equal(result.cost.modelCost, null);
  assert.ok(result.meter.inputTokens > 0 && result.meter.outputTokens > 0);
  assert.equal(result.releaseApproved, false);
  const bundle = join(temp, "bundle");
  run(["export", "repair-sum", bundle, "--approve"]);
  run(["verify", bundle]);
  run(["reproduce", bundle, join(temp, "observed")]);
  run(["restore", bundle, join(temp, "restored")]);
  assert.equal(readFileSync(join(temp, "restored/add.mjs"), "utf8"), original.replace("a - b", "a + b"));
  assert.equal(readFileSync(join(project, "add.mjs"), "utf8"), original);

  run(["run", "interrupted"]);
  await interrupt("interrupted");
  const stopped = run(["replay", "interrupted"]);
  assert.equal(stopped.meter.allocation.remainingMicros, 0);
  assert.equal(stopped.meter.allocation.launches[0].status, "unknown");
  assert.equal(stopped.meter.calls, 1);
  assert.equal(stopped.meter.unknown, 1);
  assert.equal(stopped.meter.usageComplete, false);
  assert.equal(stopped.meter.costMicros, null);
  assert.equal(stopped.cost.modelCost, null);
  assert.equal(stopped.builds.length, 1);
  assert.equal(stopped.active, null);
  run(["resume", "interrupted"]);
  run(["repair", "interrupted"], /unresolved usage/);
  assert.equal(run(["execute", "interrupted"]).meter.calls, 1);
  assert.equal(existsSync(join(tasks, ".memory")), false);
  const exported = JSON.parse(readFileSync(join(bundle, "report.json"), "utf8"));
  assert.deepEqual(readReport(exported), readReport(result));
  const candidate = exported.builds[1];
  const replay = compareHostSample(result.builds[1].review, {
    packet: candidate.review, usage: candidate.usage, version: exported.meter.reservations[0].hostVersion,
    isolation: host.supported, cancellation: stopped.meter.unknown === 1,
  }, localVersion);
  assert.deepEqual(replay.gaps, []);
  assert.equal(replay.decision.status, "passed");
  const alternate = structuredClone(candidate.review);
  alternate.task.writerId = "codex-writer";
  const attributed = compareHostSample(candidate.review, {
    packet: alternate, usage: candidate.usage, version: localVersion, isolation: true, cancellation: true,
  }, localVersion);
  // Simulate the other writer's identity in memory only. Keep provenance checks strict.
  assert.deepEqual(attributed.gaps, ["evidence"]);
  assert.deepEqual(attributed.decision, replay.decision);
  console.log(JSON.stringify({ host, listGuard: checkListGuard(), candidate: result.builds[1].buildId, measured: result.meter.charges,
    fixedRateExercise: { insufficientFundsCalls: refused.meter.calls, exact: result.meter.allocation, stopped: stopped.meter.allocation },
    interruption: stopped.meter.charges, replay: "matched", attributionControl: "same decision, provenance differs", furtherDispatch: "blocked", source: "unchanged" }, null, 2));
} finally { rmSync(temp, { recursive: true, force: true }); }
