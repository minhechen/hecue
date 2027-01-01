import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePlan, parseProject, parseReview } from "@hecue/contracts";
import { replay, totals, transition } from "@hecue/kernel";
import { projectEdits } from "../tools/host/edits.ts";
import { localInput, localUsage, localVersion, probeLocal, proposeLocally } from "../tools/host/local.ts";
import { projectPlan } from "../tools/project/plan.ts";

// Recorded counters from the pinned completion binary. The sampler includes the
// stop token on completion, or one final unevaluated token on truncation.
const completed = `common_perf_print:    sampling time =      31.93 ms
common_perf_print:    samplers time =       0.47 ms /    92 tokens
common_perf_print:        load time =     166.89 ms
common_perf_print: prompt eval time =     165.41 ms /    53 tokens (    3.12 ms per token,   320.41 tokens per second)
common_perf_print:        eval time =     381.98 ms /    38 runs   (   10.05 ms per token,    99.48 tokens per second)
common_perf_print:       total time =     581.62 ms /    91 tokens`;
const truncated = `common_perf_print:    samplers time =       0.10 ms /    51 tokens
common_perf_print: prompt eval time =     179.93 ms /    46 tokens (    3.91 ms per token,   255.65 tokens per second)
common_perf_print:        eval time =      66.94 ms /     4 runs   (   16.73 ms per token,    59.76 tokens per second)
common_perf_print:       total time =     260.61 ms /    50 tokens`;

test("offline usage excludes a stop token but charges the last token of a truncated answer", () => {
  assert.deepEqual(localUsage(completed, true), { inputTokens: 53, outputTokens: 38 });
  assert.deepEqual(localUsage(truncated, false), { inputTokens: 46, outputTokens: 5 });
});

test("missing, conflicting or malformed offline counters leave usage unresolved", () => {
  for (const line of truncated.split("\n")) {
    assert.equal(localUsage(truncated.replace(line, ""), false), null);
    assert.equal(localUsage(truncated + "\n" + line, false), null);
  }
  for (const invalid of [
    "", completed.replace("92 tokens", "91 tokens"), completed.replace("38 runs", "37 runs"),
    completed.replace("91 tokens", "92 tokens"), completed.replace("53 tokens", "53.5 tokens"),
    completed.replace("38 runs", "-38 runs"), completed.replace("38 runs", "38 tokens"),
    completed.replace("53 tokens", "9007199254740993 tokens"), completed.replace("165.41", "..."),
    completed.replace("165.41", "1.2.3"), completed + "\ncommon_perf_print: eval time = 0.20 ms / NaN runs",
  ]) assert.equal(localUsage(invalid, true), null, invalid);
});

test("internally consistent counters must still fit the context and generation limits", () => {
  const perf = (input: number, runs: number) => truncated.replace("46 tokens", input + " tokens")
    .replace("4 runs", runs + " runs").replace("50 tokens", (input + runs) + " tokens")
    .replace("51 tokens", (input + runs + 1) + " tokens");
  assert.deepEqual(localUsage(perf(1000, 767), false), { inputTokens: 1000, outputTokens: 768 });
  assert.equal(localUsage(perf(1000, 768), false), null);
  assert.equal(localUsage(perf(4096, 1), true), null);
  assert.equal(localUsage(perf(0, 4), true), null);
});

const files = [
  { path: "sum.mjs", content: "export const sum = (a, b) => a - b;\n", writable: true },
  { path: "cli.mjs", content: "console.log(sum(3, 2));\n", writable: false },
] as const;
const request = "Correct addition.";
const replacement = { path: files[0].path, before: files[0].content, after: files[0].content.replace("-", "+") };

test("a local proposal must replace the complete original of each approved file exactly once", () => {
  const apply = (...edits: unknown[]) => projectEdits(JSON.stringify({ edits }), files, true);
  assert.deepEqual(apply(replacement), [{ path: replacement.path, content: replacement.after }]);
  assert.throws(() => apply({ ...replacement, before: "a - b", after: "a + b" }), /complete original/);
  assert.throws(() => apply(replacement, { path: files[1].path, before: files[1].content, after: "pass" }), /scope/);
  assert.throws(() => apply(replacement, replacement), /Overlapping/);
  assert.throws(() => apply({ ...replacement, after: replacement.before }), /no change/);
});

test("the offline prompt counts UTF-8 bytes and restricts the schema to approved originals", () => {
  const { prompt, schema } = localInput({ request, files });
  const fields = schema.properties.edits.items.properties;
  assert.deepEqual(fields.before, { type: "string", enum: [files[0].content] });
  assert.ok("path" in fields);
  assert.deepEqual(fields.path, { type: "string", enum: [files[0].path] });
  assert.match(prompt, /Read only cli\.mjs/);
  const exact = request + "x".repeat(3200 - Buffer.byteLength(prompt));
  assert.equal(Buffer.byteLength(localInput({ request: exact, files }).prompt), 3200);
  assert.throws(() => localInput({ request: exact.slice(0, -1) + "é", files }), /3200 bytes/);
  for (const invalid of [[files[1]], [files[0], files[0]], [{ ...files[0], path: "../sum.mjs" }]]) {
    assert.throws(() => localInput({ request, files: invalid }), /inputs/);
  }
});

test("the local host is off by default and incompatible plans stop before dispatch or metering", async t => {
  const saved = process.env.HECUE_LLAMA_HOME;
  delete process.env.HECUE_LLAMA_HOME;
  t.after(() => { if (saved !== undefined) process.env.HECUE_LLAMA_HOME = saved; });
  const probe = await probeLocal();
  assert.equal(probe.supported, false);
  assert.equal(probe.version, null);
  const unexpected = async () => assert.fail("No model callbacks should run");
  const options = { request, files, signal: new AbortController().signal, timeoutMs: 5000,
    beforeLaunch: unexpected, unlaunched: unexpected, onUsage: unexpected };
  await assert.rejects(proposeLocally(options, "different-host"), /version/);
  await assert.rejects(proposeLocally(options, localVersion), /HECUE_LLAMA_HOME/);
  await assert.rejects(proposeLocally({ ...options, timeoutMs: 0 }, localVersion), /time budget/);
});

test("an approved local project cannot change writers or reserve a different host", () => {
  const spec = parseProject({
    projectId: "sums", request, files: files.map(file => file.path), share: ["sum.mjs"], writable: ["sum.mjs"],
    checks: [{ kind: "node", id: "add", entry: "cli.mjs", expectation: "Print the sum.",
      stdin: "", stdout: "5\n", stderr: "", exitCode: 0, args: [] }],
  });
  const inputDigest = "a".repeat(64);
  assert.equal(projectPlan("task", inputDigest, spec).writerId, "handoff-writer");
  const plan = projectPlan("task", inputDigest, spec, { maxCalls: 1, hostVersion: localVersion });
  assert.equal(plan.writerId, "local-writer");
  assert.throws(() => parsePlan({ ...plan, writerId: "codex-writer" }), /local writer/);
  assert.throws(() => parsePlan({ ...plan, modelLimit: { maxCalls: 1 } }), /local writer/);
  const { taskId, projectId, revision, environmentId, writerId, criteria } = plan;
  const binding = { taskId, projectId, revision, environmentId, attemptId: "base", candidateId: "base", buildId: inputDigest };
  const review = parseReview({
    protocolVersion: 1, mode: "project", task: { ...binding, writerId, request, criteria },
    evidence: [{ ...binding, id: "base.add", criterionId: "add", reviewerId: "node-observer", method: "artifact",
      sourceId: "base.add", outcome: "violated", detail: "The program printed 1 instead of 5." }],
  });
  const grant = "local-grant";
  const operation = { limitMs: 500, hypothesis: "Use addition.", prediction: "The output will be 5." };
  const state = replay([
    { type: "planned", plan }, { type: "approved", grant, model: true, expires: 5000 },
    { type: "started", grant, paths: [], operation: { ...operation, id: "base", kind: "baseline", started: 1000 } },
    { type: "received", receipt: { review, artifacts: [], patch: null, writer: "none", manifest: inputDigest, elapsedMs: 5 } },
    { type: "started", grant, paths: ["sum.mjs"], operation: { ...operation, id: "fix", kind: "candidate", started: 2000 } },
  ]);
  const reserve = { type: "reserved", operationId: "fix", inputDigest, sourceDigest: inputDigest, grant, at: 2010 } as const;
  assert.throws(() => transition(state, { ...reserve, hostVersion: "different-host" }), /version mismatch/);
  assert.equal(totals(state.charges).calls, 0);
  assert.equal(totals(transition(state, { ...reserve, hostVersion: localVersion }).charges).reserved, 1);
});

test("a requested local line insertion cannot rewrite adjacent bytes or choose another file", () => {
  const source = "function check(value) {\r\n\treturn /\\w/.test(value);\r\n}\r\n";
  const goal = "Insert a guard before line 2. Handle missing values.";
  const request = JSON.stringify({ goal, outcomes: [] });
  const input = [{ ...files[0], content: source }, files[1]];
  const { insertion, prompt } = localInput({ request, files: input });
  assert(insertion);
  assert.match(prompt, /<INSERT>/);
  const edit = (line: string) => insertion.apply(line);
  assert.deepEqual(edit("if (!value) return false;"), [{
    path: files[0].path, content: source.replace("\treturn", "\tif (!value) return false;\r\n\treturn"),
  }]);
  for (const value of ["if (a) return 9;", "if (a) return false; extra", " ", "x\ny", "x\ry", "x\u2028y", "x\0y"]) {
    assert.throws(() => edit(value), /single guard statement|Invalid host edit/);
  }
  assert.throws(() => insertion.apply(JSON.stringify({ path: "cli.mjs", line: "x" })), /single guard statement/);
  assert.throws(() => localInput({ request, files: [...input, { ...input[0]!, path: "other.ts" }] }), /one writable/);
  for (const n of [0, 4, 5, 888888]) {
    assert.throws(() => localInput({ request: JSON.stringify({ goal: "Insert a guard before line " + n }), files: input }), /line/);
  }
  assert.equal(localInput({ request: JSON.stringify({ goal: "Edit a method", outcomes: [goal] }), files: input }).insertion, undefined);
});
