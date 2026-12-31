import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import type { Usage } from "@hecue/kernel";
import { proposeProjectWithCodex, readProjectProposal } from "../tools/host/codex.ts";

const files = [
  { path: "lib/calc.js", content: "sum(a,a) - fee", writable: true },
  { path: "ui/view.js", content: "show(fee)", writable: true },
  { path: "lib/data.js", content: "fee", writable: false },
] as const;
const calc = { path: "lib/calc.js", before: "a,a", after: "a,b" };
const update = { path: "ui/view.js", before: "fee", after: "'$&'" };
const done = { type: "turn.completed", usage: { input_tokens: 11, output_tokens: 7 } };
const expected = { inputTokens: 11, outputTokens: 7 };
function answer(edits: unknown[]) {
  return { type: "item.completed", item: { type: "agent_message", text: JSON.stringify({ edits }) } };
}
const stream = (...events: unknown[]) => events.map(event => JSON.stringify(event)).join("\n");

test("a project proposal returns only changed files and applies literal text against the approved originals", async () => {
  const charged: (Usage | null)[] = [];
  const rename = { path: "lib/calc.js", before: "sum", after: "add" };
  const result = await readProjectProposal(stream(answer([calc, rename, update]), done), files,
    async usage => { charged.push(usage); });
  assert.deepEqual(charged, [expected]);
  assert.deepEqual(result, { usage: expected, replacements: [
    { path: "lib/calc.js", content: "add(a,b) - fee" },
    { path: "ui/view.js", content: "show('$&')" },
  ] });
  assert.equal(files[0].content, "sum(a,a) - fee");
});

test("any out-of-scope or ambiguous edit invalidates the full proposal and preserves its charge", async () => {
  for (const edits of [
    [calc, { ...update, path: "lib/data.js" }], [calc, { ...calc, path: "lib/../lib/calc.js" }],
    [calc, { ...update, path: "absent.js" }], [calc, { ...update, tool: "unexpected" }],
    [{ ...calc, before: "a" }], [{ ...calc, before: "absent" }], [{ ...calc, after: "a,a" }],
    [calc, { ...calc, before: "sum(a,a)" }], [calc, { ...calc, before: "a,b" }],
    [{ ...calc, after: "\0" }], [{ ...calc, after: "\ud800" }], [{ ...calc, after: "x".repeat(512 * 1024) }],
    [], Array(9).fill(calc),
  ]) {
    const charged: (Usage | null)[] = [];
    await assert.rejects(readProjectProposal(stream(answer(edits), done), files, async usage => { charged.push(usage); }));
    assert.deepEqual(charged, [expected]);
  }
});

test("project edits require a tool-free response and one measured usage record", async () => {
  const reply = answer([calc]);
  const activity = { type: "item.started", item: { type: "command_execution" } };
  for (const [events, charge] of [
    [[activity, reply, done], expected], [[reply, reply, done], expected], [[reply], null], [[reply, done, done], null],
  ] as const) {
    const charged: (Usage | null)[] = [];
    await assert.rejects(readProjectProposal(stream(...events), files, async usage => { charged.push(usage); }));
    assert.deepEqual(charged, [charge]);
  }
});

test("invalid or canceled project requests never dispatch", async () => {
  const request = { files, request: "Compute the total", signal: AbortSignal.abort(), timeoutMs: 5000,
    beforeLaunch: async () => assert.fail(), unlaunched: async () => assert.fail(), onUsage: async () => assert.fail() };
  await assert.rejects(proposeProjectWithCodex(request), /canceled/);
  await assert.rejects(proposeProjectWithCodex({ ...request, timeoutMs: 0 }), /time budget/);
  for (const bad of [[files[2]], [...files, files[0]], [{ ...files[0], path: "../calc.js" }]]) {
    await assert.rejects(proposeProjectWithCodex({ ...request, files: bad }), /project inputs/);
  }
});

// Intercept the native host boundary in a fresh process. No login, client or network is used.
test("a managed request sends the explicit project fields and constrains the response to writable paths", () => {
  const result = spawnSync(process.execPath, ["--experimental-test-module-mocks", "--input-type=module"], {
    encoding: "utf8", timeout: 10_000, env: { PATH: "/usr/bin:/bin" }, input: String.raw`
import assert from "node:assert/strict";
import { mock } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const calls = [];
const response = ${JSON.stringify(stream(answer([calc]), done))};
const files = ${JSON.stringify(files)};
mock.module("node:child_process", { exports: {
  spawnSync(file, args) {
    assert.equal(file, "mock");
    const stdout = args.includes("--version") ? "codex-cli test" : args.includes("--help")
      ? "--ignore-user-config --ephemeral --skip-git-repo-check --sandbox --no-read-memories --no-subagents --disable --web-search --effort --json --output-schema"
      : "Logged in using ChatGPT";
    return { status: 0, stdout, stderr: "" };
  },
} });
mock.module("./tools/host/isolation.ts", { exports: {
  binary: "mock", pinnedVersion: "test", checkIsolation() {}, checkSignature() {},
  isolated: cwd => ({ cwd, file: "mock", args: [] }),
} });
mock.module("./tools/host/process.ts", { exports: {
  async runProcess({ file, input, cwd }) {
    assert.equal(file, "mock");
    calls.push("dispatch");
    assert.ok(!input.includes("PRIVATE"));
    assert.deepEqual(JSON.parse(input.split("\n").at(-1)), { request: "Add both inputs", files });
    const schema = JSON.parse(readFileSync(join(cwd, "answer.json"), "utf8"));
    assert.deepEqual(schema.properties.edits.items.properties.path.enum, ["lib/calc.js", "ui/view.js"]);
    return { code: 0, stdout: response, stderr: "" };
  },
} });
const { proposeProjectWithCodex } = await import("./tools/host/codex.ts");
const request = {
  request: "Add both inputs", files: files.map(item => ({ ...item, notes: "PRIVATE" })), checks: ["PRIVATE"],
  signal: new AbortController().signal, timeoutMs: 5000,
  beforeLaunch: async () => calls.push("reserved"), unlaunched: async () => assert.fail(),
  onUsage: async usage => calls.push(usage),
};
await assert.rejects(proposeProjectWithCodex({ ...request, request: "x".repeat(512 * 1024) }), /exceeds/);
const proposal = await proposeProjectWithCodex(request);
assert.deepEqual(proposal.replacements, [{ path: "lib/calc.js", content: "sum(a,b) - fee" }]);
assert.deepEqual(calls, ["reserved", "dispatch", { inputTokens: 11, outputTokens: 7 }]);
`,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
});

test("an unusable plan is charged before parsing and cannot trigger a tool or an implicit retry", async () => {
  const { readPlanningResponse } = await import("../tools/host/codex.ts");
  const response = (text: string) => ({ type: "item.completed", item: { type: "agent_message", text } });
  const charged: (Usage | null)[] = [];
  async function meter(usage: Usage | null) { charged.push(usage); }
  const plan = { blocked: "Missing a supported entry.", notes: [], checks: [] };
  assert.deepEqual(await readPlanningResponse(stream(response(JSON.stringify(plan)), done), meter), plan);
  await assert.rejects(readPlanningResponse(stream(response("{"), done), meter), /Malformed/);
  await assert.rejects(readPlanningResponse(stream(response("x".repeat(131073)), done), meter), /exceeds/);
  await assert.rejects(readPlanningResponse(stream({ type: "item.started", item: { type: "tool" } }, done), meter), /tool/);
  await assert.rejects(readPlanningResponse(stream(response("{}")), meter), /Incomplete/);
  assert.deepEqual(charged, [expected, expected, expected, expected, null]);
});
