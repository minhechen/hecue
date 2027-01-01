// Offline regression on Hecue's own meter. The repair is a known-good handoff.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ModuleCheck, ProjectSpec } from "@hecue/contracts";
import type { Charge, totals } from "../packages/kernel/src/meter.ts";
import { readReport } from "./sdk.ts";

const file = "packages/kernel/src/meter.ts";
const source = join(import.meta.dirname, "..", file);
const original = readFileSync(source, "utf8");
const expression = "const calls = reserved + settled + unknown;";
assert.equal(original.split(expression).length, 2, "Update the regression site when the meter changes");
const regression = original.replace(expression, "const calls = reserved + settled;");
const entry = "meter.ts";
const id = "self-meter";

function check(id: string, expectation: string, charges: Charge[], expected: ReturnType<typeof totals>): ModuleCheck {
  return { id, expectation, kind: "module", entry, exportName: "totals", preserveArguments: true,
    arguments: JSON.stringify([charges]), result: JSON.stringify(expected) };
}

// Literal expectations keep the oracle independent of the implementation being tested.
const unresolved = { calls: 1, settled: 0, voided: 0, usageComplete: false, inputTokens: 0,
  outputTokens: 0, cachedInputTokens: 0, totalTokens: 0, costMicros: null };
const recipe: ProjectSpec = {
  projectId: "hecue", files: [entry], writable: [entry], share: [],
  request: "Count calls with unknown usage against the call limit. Preserve reservations, voids and measured usage.",
  checks: [
    check("unknown", "Count an unresolved dispatch and keep usage incomplete.",
      [{ attemptId: "a", status: "unknown", usage: null }], { ...unresolved, reserved: 0, unknown: 1 }),
    check("reserved", "Keep pending reservations in the call total.",
      [{ attemptId: "b", status: "reserved", usage: null }], { ...unresolved, reserved: 1, unknown: 0 }),
    check("measured", "Exclude voids and count cached tokens only once.", [
      { attemptId: "c", status: "settled", usage: { inputTokens: 9, cachedInputTokens: 4, outputTokens: 3 } },
      { attemptId: "d", status: "void", usage: null },
    ], { calls: 1, reserved: 0, settled: 1, unknown: 0, voided: 1, usageComplete: true,
      inputTokens: 9, outputTokens: 3, cachedInputTokens: 4, totalTokens: 12, costMicros: null }),
  ],
};

// Withhold this mixed ledger from the repair task and measure the restored files separately.
const holdout = check("mixed", "Count each unresolved call once alongside measured and voided calls.", [
  { attemptId: "e", status: "unknown", usage: null },
  { attemptId: "f", status: "settled", usage: { inputTokens: 5, outputTokens: 2 } },
  { attemptId: "g", status: "reserved", usage: null },
  { attemptId: "h", status: "void", usage: null },
  { attemptId: "i", status: "unknown", usage: null },
], { calls: 4, reserved: 1, settled: 1, unknown: 2, voided: 1, usageComplete: false,
  inputTokens: 5, outputTokens: 2, cachedInputTokens: null, totalTokens: 7, costMicros: null });

const temp = mkdtempSync(join(tmpdir(), "hecue-self-"));
const env = { HECUE_HOME: join(temp, "tasks"), HOME: temp, PATH: "/usr/bin:/bin", NODE_COMPILE_CACHE: join(temp, "compile") };
function run(args: string[], reject?: RegExp) {
  const result = spawnSync(process.execPath, [join(import.meta.dirname, "cli.ts"), ...args],
    { env, encoding: "utf8", timeout: 90000 });
  assert.equal(result.status, reject ? 1 : 0, args[0] + " " + (result.error?.message ?? result.stderr + result.stdout));
  if (reject) return assert.match(result.stderr, reject);
  return JSON.parse(result.stdout);
}

try {
  assert.ok(process.argv.length <= 3, "Usage: node tools/check-self.ts [NEW_EVIDENCE_DIRECTORY]");
  const evidence = process.argv[2] ? resolve(process.argv[2]) : join(temp, "evidence");
  mkdirSync(evidence, { mode: 0o700 });
  const input = join(temp, "input");
  const handoff = join(temp, "handoff");
  const spec = join(temp, "project.json");
  mkdirSync(input);
  mkdirSync(handoff);
  writeFileSync(join(input, entry), regression);
  writeFileSync(join(handoff, entry), original);
  writeFileSync(spec, JSON.stringify(recipe));
  const { plan } = run(["project", id, input, spec]);
  assert.equal(plan.writerId, "handoff-writer");
  assert.equal(plan.modelLimit, undefined);
  run(["approve", id]);
  const baseline = run(["run", id]);
  assert.equal(readReport(baseline).status, "failed");
  const preview = join(temp, "preview");
  run(["export", id, preview, "--approve"]);
  const refused = join(temp, "refused");
  run(["restore", preview, refused], /Restore requires a passing project bundle/);
  assert.equal(existsSync(refused), false);

  const challenge = run(["challenge", id, handoff, input, join(evidence, "challenge"), "--approve"]);
  assert.equal(challenge.status, "detected");
  assert.deepEqual(challenge.detectedBy, [{ criterionId: "unknown", category: "authored" }]);
  const repaired = run(["repair", id, handoff]);
  const { builds, status } = readReport(repaired);
  assert.deepEqual(builds.map(b => b.status), ["failed", "passed"]);
  assert.equal(status, "passed");
  assert.equal(repaired.releaseApproved, false);
  assert.equal(repaired.meter, undefined);
  assert.equal(challenge.rejected.buildId, builds[0]!.buildId);
  assert.equal(challenge.reference.buildId, builds[1]!.buildId);

  const bundle = join(evidence, "bundle");
  run(["export", id, bundle, "--approve"]);
  run(["verify", bundle]);
  const restored = join(temp, "restored");
  assert.equal(run(["restore", bundle, restored]).buildId, builds[1]!.buildId);
  assert.equal(readFileSync(join(restored, entry), "utf8"), original);
  const extra = join(evidence, "holdout.json");
  const second = id + "-holdout";
  writeFileSync(extra, JSON.stringify({ ...recipe, checks: [holdout] }, null, 2));
  run(["project", second, input, extra]);
  run(["approve", second]);
  const mixed = run(["challenge", second, restored, input, join(evidence, "holdout"), "--approve"]);
  assert.equal(mixed.status, "detected");
  assert.deepEqual(mixed.detectedBy, [{ criterionId: "mixed", category: "authored" }]);
  assert.equal(mixed.reference.buildId, builds[1]!.buildId);
  assert.equal(mixed.rejected.buildId, builds[0]!.buildId);

  const { results } = run(["reproduce", bundle, join(evidence, "reproduced")]);
  assert.deepEqual(results, builds.map(({ buildId }, i) => ({
    buildId, restored: true, fresh: recipe.checks.map(({ id: criterionId }) => ({
      criterionId, outcome: i === 0 && criterionId === "unknown" ? "violated" : "met",
    })),
  })));
  assert.equal(readFileSync(join(input, entry), "utf8"), regression);
  assert.equal(readFileSync(source, "utf8"), original);
  const summary = JSON.stringify({ status, file, sha256: createHash("sha256").update(original).digest("hex"),
    mode: "authored checks and known-good handoff", modelCalls: 0, releaseApproved: repaired.releaseApproved,
    previewRestore: "refused", challenge: challenge.status, holdout: mixed.status,
    builds, results, ...(process.argv[2] && { evidence }) }, null, 2);
  if (process.argv[2]) writeFileSync(join(evidence, "summary.json"), summary + "\n");
  console.log(summary);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
