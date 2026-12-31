import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Only the model is replaced. The runtime measures actual CLI output in fresh
// restricted processes and persists the grants, edits, observations and charges.
const exercise = String.raw`
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";
import { pathToFileURL } from "node:url";

const home = process.env.HOME;
const source = join(home, "source");
const paths = ["lib/upper.mjs", "lib/lower.mjs"];
const original = "export default value => value;\n";
const fixed = ["Upper", "Lower"].map(style => original.replace("value;", "value.to" + style + "Case();"));
const entry = "driver.mjs";
mkdirSync(join(source, "lib"), { recursive: true });
for (const path of paths) writeFileSync(join(source, path), original);
writeFileSync(join(source, entry), [
  'import upper from "./lib/upper.mjs";',
  'import lower from "./lib/lower.mjs";',
  'import { readFileSync } from "node:fs";',
  'const convert = process.argv[2] === "private-a" ? upper : lower;',
  'console.log("driver result", convert(readFileSync(0, "utf8")));',
].join("\n"));
const check = { kind: "node", entry, stdin: "MiXeD", stderr: "", exitCode: 0 };
const spec = {
  projectId: "convert", request: "Support both case transformations.",
  files: [entry, ...paths], writable: paths, share: paths,
  checks: [
    { ...check, id: "up", expectation: "Uppercase input.", args: ["private-a"], stdout: "driver result MIXED\n" },
    { ...check, id: "down", expectation: "Lowercase input.", args: ["private-b"], stdout: "driver result mixed\n" },
  ],
};

let calls = 0;
async function proposal(options) {
  const { request, files, beforeLaunch, onUsage } = options;
  assert.ok(calls < 2);
  assert.deepEqual(files, paths.map((path, i) => ({
    path, writable: true, content: calls === 1 && i === 0 ? fixed[0] : original,
  })));
  assert.deepEqual(JSON.parse(request), {
    goal: spec.request,
    outcomes: spec.checks.map(({ expectation }, i) => ({
      expectation, result: calls === 1 && i === 0 ? "met" : "violated",
    })),
  });
  assert.doesNotMatch(JSON.stringify(options), /driver|private-|mixed|stdin|stdout|stderr/i);
  await beforeLaunch();
  const index = calls++;
  const usage = { inputTokens: 100 + index, outputTokens: 20 };
  await onUsage(usage);
  return { replacements: [{ path: paths[index], content: fixed[index] }], usage };
}
mock.module(pathToFileURL(join(process.cwd(), "tools/host/codex.ts")), {
  exports: { planWithCodex: () => assert.fail(), probeCodex: () => assert.fail(), proposeWithCodex: () => assert.fail(), proposeProjectWithCodex: proposal },
});
const { createProject } = await import("./tools/project/plan.ts");
const { executeManaged, perform } = await import("./tools/runtime/run.ts");
const { append, load } = await import("./tools/runtime/journal.ts");
const { report } = await import("./tools/runtime/report.ts");
const { restorePatch } = await import("./tools/host/workspace.ts");

async function execute(id, directory) {
  const root = join(home, id);
  const task = await createProject(home, id, directory, spec, { maxCalls: 2 });
  const approved = await append(root, task, {
    type: "approved", model: true, grant: id + "-grant", expires: Date.now() + 120000,
  });
  const result = await executeManaged(root, approved);
  assert.equal(result.state.phase, "finished");
  const reopened = await executeManaged(root, await load(root));
  assert.equal(reopened.digest, result.digest);
  return report(root, reopened);
}

const run = await execute("repair", source);
assert.equal(calls, 2);
assert.equal(run.status, "passed");
assert.deepEqual(run.builds.map(b => b.status), ["failed", "failed", "passed"]);
assert.deepEqual(run.builds.map(b => b.findings.map(f => f.status)), [
  ["failed", "failed"], ["passed", "failed"], ["passed", "passed"],
]);
assert.equal(run.meter.calls, 2);
assert.equal(run.meter.settled, 2);
assert.deepEqual(run.meter.reservations.map(r => r.sourceDigest), run.builds.slice(0, -1).map(b => b.buildId));
assert.equal(run.meter.totalTokens, 241);
assert.equal(new Set(run.builds.map(b => b.buildId)).size, 3);
const root = join(home, "repair");
const expected = [["MiXeD", "MiXeD"], ["MIXED", "MiXeD"], ["MIXED", "mixed"]];
for (const [i, build] of run.builds.entries()) {
  assert.deepEqual(build.missing, []);
  for (const [j, rule] of spec.checks.entries()) {
    const file = join(root, build.attemptId, "evidence", rule.id + ".json");
    const record = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(record.buildId, build.buildId);
    assert.equal(record.reading.stdout, "driver result " + expected[i][j] + "\n");
  }
}

// The final patch must stand alone against the unmodified source.
const restored = join(home, "restored");
const candidate = run.builds.at(-1);
restorePatch(source, join(root, candidate.patch), restored, candidate.buildId, paths);
for (const [i, path] of paths.entries()) {
  assert.equal(readFileSync(join(source, path), "utf8"), original);
  assert.equal(readFileSync(join(restored, path), "utf8"), fixed[i]);
}
const unchanged = await execute("unchanged", restored);
assert.equal(unchanged.builds.length, 1);
assert.equal(unchanged.builds[0].buildId, candidate.buildId);
assert.equal(unchanged.status, "passed");
assert.equal(unchanged.meter.calls, 0);
const drift = await createProject(home, "drift", source, spec, { maxCalls: 1 });
const dir = join(home, "drift");
const grant = await append(dir, drift, { type: "approved", model: true, grant: "test", expires: Date.now() + 120000 });
const baseline = await perform(dir, grant, { kind: "codex" });
Object.defineProperty(process.versions, "node", {value: "24.99.0"});
await assert.rejects(executeManaged(dir, baseline), /environment drift/);
assert.deepEqual((await load(dir)).state.charges, []);
assert.equal(calls, 2);
`;

test("project edits accumulate, each build runs every private check and a passing baseline spends nothing", () => {
  test.skip(process.platform !== "darwin", "Native project isolation requires macOS");
  const home = mkdtempSync(join(tmpdir(), "hecue-project-loop-"));
  try {
    const child = spawnSync(process.execPath, ["--experimental-test-module-mocks", "--input-type=module"], {
      input: exercise, timeout: 45_000, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home, CODEX_HOME: home },
    });
    expect(child.status, child.error?.message ?? child.stderr).toBe(0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
