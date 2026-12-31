import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The initial checks both pass. Only the independent reviewer notices that the
// implementation normalizes spaces but leaves embedded tabs untouched.
const exercise = String.raw`
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";
import { pathToFileURL } from "node:url";

const home = process.env.HOME;
const source = join(home, "source");
const entry = "bin/title.mjs";
const library = "lib/title.mjs";
const goal = "In the CLI, trim a title and collapse every whitespace run to one space. Preserve spelling and case.";
const original = 'export default title => title.trim().replace(/ +/g, " ");\n';
const fixed = original.replace("/ +/g", "/\\s+/g");
mkdirSync(join(source, "bin"), { recursive: true });
mkdirSync(join(source, "lib"));
writeFileSync(join(source, library), original);
writeFileSync(join(source, entry), 'import normalize from "../lib/title.mjs"; console.log(normalize(process.argv[2]));\n');
writeFileSync(join(source, ".env"), "OUT_OF_SCOPE");
writeFileSync(join(source, "unrelated.mjs"), 'console.log("OUT_OF_SCOPE");\n');

const check = (category, expectation, input, result) => ({
  kind: "node", entry, category, expectation, args: [input], stdin: "", stdout: result + "\n", stderr: "", exitCode: 0,
});
const primary = [
  check("target", "Collapse consecutive spaces.", "  Opal   Road  ", "Opal Road"),
  check("control", "Preserve mixed case.", "iOS Guide", "iOS Guide"),
];
const extra = [
  check("boundary", "Keep Violet Path separated.", "Violet\t\tPath", "Violet Path"),
  check("boundary", "Remove the whitespace-only title.", "   ", ""),
];
let root;
let calls = [];
async function charge(options, kind) {
  assert.equal(options.signal.aborted, false);
  await options.beforeLaunch();
  const { state } = await load(root);
  assert.equal(state.active.kind, kind);
  assert.equal(state.charges.at(-1).status, "reserved");
  assert.equal(state.charges.at(-1).attemptId, state.active.id);
  const usage = { inputTokens: 100, outputTokens: 20 };
  calls.push(kind);
  await options.onUsage(usage);
  return usage;
}

async function planWithCodex(options) {
  const draft = calls.length === 0;
  assert.ok(options.request.includes(goal));
  assert.ok(options.request.includes(library));
  assert.doesNotMatch(options.request, /OUT_OF_SCOPE/);
  if (draft) {
    await charge(options, "design");
    return { blocked: "", writable: [library], notes: ["CLI output is one line."], checks: primary };
  }
  assert.match(options.request, /Opal Road/);
  await charge(options, "challenge");
  return { blocked: "", notes: ["Mixed whitespace can survive an ASCII-only normalizer."], checks: extra };
}

async function proposeProjectWithCodex(options) {
  assert.deepEqual(calls, ["design", "challenge"]);
  const before = await load(root);
  assert.equal(before.state.plan.intent.stage, "locked");
  assert.equal(before.state.receipts.length, 1);
  assert.equal(JSON.parse(options.request).goal, goal);
  assert.doesNotMatch(JSON.stringify(options), /Opal|Violet|iOS Guide|ASCII-only|OUT_OF_SCOPE|whitespace-only/);
  assert.deepEqual(options.files.filter(f => f.writable).map(f => f.path), [library]);
  const usage = await charge(options, "candidate");
  return { replacements: [{ path: library, content: fixed }], usage };
}

mock.module(pathToFileURL(join(process.cwd(), "tools/host/codex.ts")), {
  exports: { probeCodex: () => assert.fail(), proposeWithCodex: () => assert.fail(), planWithCodex, proposeProjectWithCodex },
});
const { createIntent } = await import("./tools/project/plan.ts");
const { append, load } = await import("./tools/runtime/journal.ts");
const { executeManaged } = await import("./tools/runtime/run.ts");
const { report, exportBundle, verifyBundle } = await import("./tools/runtime/report.ts");

async function execute(id, directory, limits = {}) {
  root = join(home, id);
  calls = [];
  const task = await createIntent(home, id, directory, goal, { maxCalls: 4, ...limits });
  assert.equal(task.state.plan.intent.stage, "mapped");
  assert.deepEqual([...task.state.plan.project.files].sort(), [entry, library]);
  assert.equal(task.state.charges.length, 0);
  const approved = await append(root, task, { type: "approved", model: true, grant: id + "-grant", expires: Date.now() + 120000 });
  const result = await executeManaged(root, approved);
  const replay = await load(root);
  assert.deepEqual(replay.state, result.state);
  assert.equal((await executeManaged(root, replay)).digest, result.digest);
  const data = report(root, replay);
  assert.equal(data.meter.calls, calls.length);
  assert.equal(data.meter.settled, calls.length);
  assert.equal(data.meter.totalTokens, calls.length * 120);
  return data;
}

const changed = await execute("repair", source);
assert.deepEqual(calls, ["design", "challenge", "candidate"]);
assert.deepEqual(changed.attempts.map(op => op.kind), ["design", "challenge", "baseline", "candidate"]);
assert.equal(changed.phase, "finished");
assert.equal(changed.status, "passed");
assert.equal(changed.plan.intent.primaryCount, 2);
assert.deepEqual(changed.plan.writable, [library]);
assert.deepEqual(changed.builds.map(b => b.findings.map(f => f.status)), [
  ["passed", "passed", "failed", "passed"], ["passed", "passed", "passed", "passed"],
]);
assert.equal(readFileSync(join(source, library), "utf8"), original);

const bundle = join(home, "bundle");
exportBundle(root, await load(root), bundle, true);
const { results } = await verifyBundle(bundle, join(home, "repeat"));
assert.deepEqual(results.map(b => b.fresh.map(f => f.outcome)), [
  ["met", "met", "violated", "met"], ["met", "met", "met", "met"],
]);

const restored = join(home, "restored");
await verifyBundle(bundle, restored, true);
const passing = await execute("passing", restored);
assert.equal(passing.status, "passed");
assert.deepEqual(calls, ["design", "challenge"]);
assert.equal(passing.builds.length, 1);
assert.equal(passing.builds[0].buildId, changed.builds[1].buildId);

const stopped = await execute("limited", source, { maxTokens: 120 });
assert.deepEqual(calls, ["design"]);
assert.equal(stopped.plan.intent.stage, "drafted");
assert.equal(stopped.status, "pending");
assert.equal(stopped.builds.length, 0);
`;

test("an independent boundary case drives a scoped repair and planning shares the durable token limit", () => {
  test.skip(process.platform !== "darwin", "Native project isolation requires macOS");
  const home = mkdtempSync(join(tmpdir(), "hecue-intent-loop-"));
  try {
    const child = spawnSync(process.execPath, ["--experimental-test-module-mocks", "--input-type=module"], {
      input: exercise, timeout: 45_000, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home, CODEX_HOME: home },
    });
    expect(child.status, child.error?.message ?? child.stderr).toBe(0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
