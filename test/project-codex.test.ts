import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import type { Usage } from "@hecue/kernel";
import { proposeProjectWithCodex, readProjectProposal } from "../tools/host/codex.ts";
import { compactScope, isRetryHint, numberedFiles, ProposalError, type RetryHint } from "../tools/host/edits.ts";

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

test("only eligible failures produce a fixed corrective hint after usage settlement", async () => {
  const charge: (Usage | null)[] = [];
  const meter = async (usage: Usage | null) => { charge.push(usage); };
  const output = answer([calc]);
  const badAnchor = { ...calc, before: "PRIVATE" };
  const mismatch = answer([badAnchor]);
  for (const [events, code] of [
    [[mismatch, done], "anchor"],
    [[answer(Array(9).fill(calc)), done], "count"],
    [[answer([{ ...calc, before: "a" }]), done], "anchor"],
    [[answer([calc, { ...calc, before: "sum(a,a)" }]), done], "overlap"],
    [[answer([{ ...calc, after: calc.before }]), done], "unchanged"],
    [[answer([calc, { ...calc, before: "fee", after: "fee" }]), done], "unchanged"],
    [[answer([calc, { path: files[1].path, before: files[1].content, after: files[1].content }]), done], "unchanged"],
    [[output, mismatch, done], "ambiguous"],
  ] as const) {
    charge.length = 0;
    await assert.rejects(readProjectProposal(stream(...events), files, meter), error => {
      assert.deepEqual(charge, [expected]);
      assert.ok(error instanceof ProposalError && isRetryHint(error.code));
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /PRIVATE/);
      return true;
    });
  }
  const tool = { type: "item.completed", item: { type: "command_execution" } };
  for (const events of [[output, mismatch, tool, done], [output, output, done, output],
    [answer([...Array(9).fill(calc), { ...calc, path: "unauthorized" }]), done],
    [mismatch, mismatch], [output, output, done, done], [answer([badAnchor, { ...calc, path: "unauthorized" }]), done],
    [answer([badAnchor, { ...calc, before: "" }]), done], [answer([badAnchor, { ...calc, after: "\0" }]), done]]) {
    charge.length = 0;
    await assert.rejects(readProjectProposal(stream(...events), files, meter), err => !(err instanceof ProposalError));
    assert.equal(charge.length, 1);
  }
  await assert.rejects(readProjectProposal(stream(output, output, done), files, meter, "mismatch"), /mismatch/);
  await assert.rejects(readProjectProposal(stream(mismatch, done), files, async () => { throw new Error("Ledger unavailable"); }),
    /Ledger unavailable/);
});

test("numbered corrections require exact inclusive boundaries against the same original", async () => {
  const path = "logic.ts", content = "  first();\r\n  tick();\r\n  tick();\r\n  done();\r\n";
  const original = [{ path, content, writable: true }];
  const apply = (...edits: unknown[]) =>
    readProjectProposal(stream(answer(edits), done), original, async usage => { assert.deepEqual(usage, expected); }, undefined, true);
  const rows = numberedFiles(original)[0]!.lines!;
  assert.deepEqual(rows.map(r => r[1]), ["  first();", "  tick();", "  tick();", "  done();", ""]);
  assert.notEqual(rows[1]![0], rows[2]![0]);
  const single = { path, first: rows[2]![0], last: rows[2]![0], after: "  tick(2);" };
  const span = { path, first: rows[0]![0], last: rows[1]![0], after: "  start();" };
  assert.deepEqual((await apply(single, span)).replacements, [{ path, content: "  start();\r\n  tick(2);\r\n  done();\r\n" }]);
  for (const change of [{ first: "1|  tick();" }, { first: "3|tick();" }, { first: "03|  tick();" },
    { last: rows[1]![0] }, { last: "4|  tick(2);" }, { first: rows[4]![0], last: rows[4]![0] },
    { first: numberedFiles([{ path, content: content + " ", writable: true }])[0]!.lines![2]![0] },
    { first: numberedFiles([{ path: "other", content, writable: true }])[0]!.lines![2]![0] }]) {
    await assert.rejects(apply({ ...single, ...change }), { code: "anchor" });
  }
  await assert.rejects(apply(single, { ...span, last: single.last }), { code: "overlap" });
  await assert.rejects(apply({ ...single, after: "  tick();" }), { code: "unchanged" });
  await assert.rejects(apply(span, { ...single, after: "  tick();" }), { code: "unchanged" });
  await assert.rejects(apply({ ...single, path: "other" }), /scope/);
  await assert.rejects(apply({ ...single, before: "tick()" }), /Invalid host edit/);
  await assert.rejects(apply({ ...single, after: "\0" }), /Invalid host edit/);
  assert.equal(original[0]!.content, content);
});

test("invalid or canceled project requests never dispatch", async () => {
  const request = { files, request: "Compute the total", signal: AbortSignal.abort(), timeoutMs: 5000,
    beforeLaunch: async () => assert.fail(), unlaunched: async () => assert.fail(), onUsage: async () => assert.fail() };
  await assert.rejects(proposeProjectWithCodex(request), /canceled/);
  for (const code of ["constructor", "__proto__", "anchor\nPRIVATE", null, 1]) {
    assert.equal(isRetryHint(code), false);
    await assert.rejects(proposeProjectWithCodex({ ...request, retryHint: code as RetryHint }), /Invalid proposal retry hint/);
  }
  await assert.rejects(proposeProjectWithCodex({ ...request, timeoutMs: 0 }), /time budget/);
  for (const bad of [[files[2]], [...files, files[0]], [{ ...files[0], path: "../calc.js" }]]) {
    await assert.rejects(proposeProjectWithCodex({ ...request, files: bad }), /project inputs/);
  }
});

// Intercept the native host boundary in a fresh process. No login, client or network is used.
test("a managed request sends the explicit project fields and constrains the response to writable paths", () => {
  const label = numberedFiles(files)[0]!.lines![0]![0];
  const result = spawnSync(process.execPath, ["--experimental-test-module-mocks", "--input-type=module"], {
    encoding: "utf8", timeout: 10_000, env: { PATH: "/usr/bin:/bin" }, input: String.raw`
import assert from "node:assert/strict";
import { mock } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const calls = [];
const response = ${JSON.stringify(stream(answer([calc]), done))};
const invalid = ${JSON.stringify(stream(answer([{ ...calc, before: "PRIVATE" }]), done))};
const corrected = ${JSON.stringify(stream(answer([{ path: calc.path, first: label, last: label,
  after: "sum(a,b) - fee" }]), done))};
const files = ${JSON.stringify(files)};
const large = [files[0], { ...files[1], content: "x".repeat(48 * 1024) }, files[2]];
let failure = false;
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
    const schema = JSON.parse(readFileSync(join(cwd, "answer.json"), "utf8"));
    assert.equal(schema.properties.edits.minItems, 1);
    assert.equal(schema.properties.edits.maxItems, 8);
    const data = JSON.parse(input.split("\n").at(-1));
    assert.deepEqual(schema.properties.edits.items.properties.path.enum, ["lib/calc.js", "ui/view.js"]);
    if (data.request === "Add both inputs in a large project") {
      assert.deepEqual(schema.properties.edits.items.required, ["path", "before", "after"]);
      assert.match(input, /unique exact substring/);
      assert.deepEqual(data.files, large);
      writeFileSync(join(cwd, "final.txt"), JSON.parse(response.split("\n")[0]).item.text);
      return { code: 0, stdout: response, stderr: "" };
    }
    if (schema.properties.edits.items.required.length === 2) {
      assert.deepEqual(schema.properties.edits.items.required, ["path", "after"]);
      assert.match(input, /COMPLETE final file/);
      if (data.request === "Repair repeated file") assert.match(input, /previous proposal repeated a path/);
      assert.deepEqual(data.files, files);
      const stdout = ${JSON.stringify(stream(answer([{ path: "lib/calc.js", after: "sum(a,b) - fee" },
        { path: files[1].path, after: files[1].content }]), done))};
      writeFileSync(join(cwd, "final.txt"), JSON.parse(stdout.split("\n")[0]).item.text);
      return { code: 0, stdout, stderr: "" };
    }
    if (schema.properties.edits.items.properties.first) {
      assert.deepEqual(schema.properties.edits.items.required, ["path", "first", "last", "after"]);
      assert.match(input, /earlier target was missing or ambiguous|earlier list exceeded eight edits/);
      assert.deepEqual(data, { request: "Add both inputs", files: ${JSON.stringify(numberedFiles(files))} });
      return { code: 0, stdout: corrected, stderr: "" };
    }
    assert.deepEqual(data, { request: "Add both inputs", files });
    return { code: 0, stdout: failure ? invalid : response, stderr: "" };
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
calls.length = 0;
failure = true;
await assert.rejects(proposeProjectWithCodex(request), { code: "anchor" });
assert.deepEqual(calls, ["reserved", "dispatch", { inputTokens: 11, outputTokens: 7 }]);
calls.length = 0;
const retry = await proposeProjectWithCodex({ ...request, retryHint: "anchor" });
assert.deepEqual(retry.replacements, proposal.replacements);
assert.deepEqual(calls, ["reserved", "dispatch", { inputTokens: 11, outputTokens: 7 }]);
calls.length = 0;
const shorter = await proposeProjectWithCodex({ ...request, retryHint: "count" });
assert.deepEqual(shorter.replacements, proposal.replacements);
assert.deepEqual(calls, ["reserved", "dispatch", { inputTokens: 11, outputTokens: 7 }]);
calls.length = 0;
const compact = await proposeProjectWithCodex({ ...request, model: "writer" });
assert.deepEqual(compact.replacements, proposal.replacements);
assert.deepEqual(calls, ["reserved", "dispatch", { inputTokens: 11, outputTokens: 7 }]);
calls.length = 0;
const combined = await proposeProjectWithCodex({ ...request, model: "writer", request: "Repair repeated file", retryHint: "overlap" });
assert.deepEqual(combined.replacements, proposal.replacements);
assert.deepEqual(calls, ["reserved", "dispatch", { inputTokens: 11, outputTokens: 7 }]);
calls.length = 0;
const excerpt = await proposeProjectWithCodex({ ...request, model: "writer",
  request: "Add both inputs in a large project", files: large });
assert.deepEqual(excerpt.replacements, proposal.replacements);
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

test("only a matching final record can disambiguate a plain progress update", async () => {
  const message = (text: string) => ({ type: "item.completed", item: { type: "agent_message", text } });
  const progress = message("Checking the existing behavior.");
  const result = answer([calc]);
  const final = result.item.text;
  const charged: (Usage | null)[] = [];
  const meter = async (usage: Usage | null) => { charged.push(usage); };
  const output = stream(progress, result, done);
  const proposal = await readProjectProposal(output, files, meter, final + "\n");
  assert.equal(proposal.replacements[0]!.content, "sum(a,b) - fee");
  await assert.rejects(readProjectProposal(output, files, meter), /Ambiguous/);
  await assert.rejects(readProjectProposal(output, files, meter, ""), /mismatch/);
  await assert.rejects(readProjectProposal(output, files, meter, answer([update]).item.text), /mismatch/);
  await assert.rejects(readProjectProposal(stream(answer([update]), result, done), files, meter, final), /Ambiguous/);
  await assert.rejects(readProjectProposal(stream(result, result, done), files, meter, final), /Ambiguous/);
  assert.deepEqual(charged, Array(6).fill(expected));
});

test("compact scopes count two through eight writable files totaling at most 48 KiB of UTF-8", () => {
  const targets = Array.from({ length: 9 }, (_, i) => ({ path: i + ".js", writable: true, content: "x" }));
  const reference = { ...files[2], content: "x".repeat(50000) };
  for (let count = 0; count <= 9; count++) {
    assert.equal(compactScope([...targets.slice(0, count), reference]), count >= 2 && count <= 8);
  }
  const half = "é".repeat(12 * 1024);
  const limit = targets.slice(0, 2).map(file => ({ ...file, content: half }));
  assert.ok(compactScope([...limit, reference]));
  assert.equal(compactScope([...limit, targets[2]!]), false);
});

test("compact replacements validate all paths, unique files, size and contents before returning any write", async () => {
  const scope = [...files, { path: "index.js", writable: true, content: "start()" },
    { path: "style.css", writable: true, content: "a { color: red }" }];
  const good = { path: "style.css", after: "a { color: blue }" };
  const echo = { path: "index.js", after: "start()" };
  const apply = (edits: unknown[], selected = scope) =>
    readProjectProposal(stream(answer(edits), done), selected, async usage => assert.deepEqual(usage, expected),
      undefined, "replacement");
  assert.deepEqual((await apply([good])).replacements, [{ path: good.path, content: good.after }]);
  assert.deepEqual((await apply([echo, good])).replacements, [{ path: good.path, content: good.after }]);
  assert.deepEqual((await apply([good, { ...echo, after: "start()\n" }])).replacements, [
    { path: echo.path, content: "start()\n" }, { path: good.path, content: good.after },
  ]);
  await assert.rejects(apply([good, good]), { code: "overlap" });
  await assert.rejects(apply([echo, { ...echo, after: "stop()" }]), { code: "overlap" });
  await assert.rejects(apply([good, { path: files[2].path, after: files[2].content }]), /scope/);
  await assert.rejects(apply([echo, { path: files[0].path, after: files[0].content }]), { code: "unchanged" });
  await assert.rejects(apply([good, { ...echo, after: "" }]), { code: "unchanged" });
  await assert.rejects(apply([good, { path: "blank", after: " " }],
    [...scope, { path: "blank", writable: true, content: " " }]), { code: "unchanged" });
  await assert.rejects(apply([good, { ...echo, after: null }]), /Invalid host edit/);
  await assert.rejects(apply([good, { ...echo, after: "\0" }]), /Invalid host edit/);
  await assert.rejects(apply([{ ...good, before: "red" }]), /Invalid host edit/);
  await assert.rejects(apply([{ ...good, after: " " }]), { code: "unchanged" });
  await assert.rejects(apply([good], [...scope, { path: "long", writable: true, content: "x".repeat(50000) }]), /compact scope/);
  assert.equal(scope.at(-1)?.content, "a { color: red }");
});
