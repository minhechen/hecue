import { expect, test } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModuleCheck } from "@hecue/contracts";
import { manifest } from "../tools/host/workspace.ts";
import { judgeModule, observeModule } from "../tools/project/node.ts";
import { verifyProject } from "../tools/project/observe.ts";
import { createProject } from "../tools/project/plan.ts";
import { append, load } from "../tools/runtime/journal.ts";
import { perform } from "../tools/runtime/run.ts";

test.skip(process.platform !== "darwin", "Native module isolation requires macOS");

const check: ModuleCheck = {
  kind: "module", id: "add", expectation: "Add two numbers.",
  entry: "index.mjs", exportName: "default", arguments: "[3, 4]", result: "7",
};
const signal = new AbortController().signal;

test("offline modules run in fresh read-only processes with literal arguments and separate logs", async () => {
  const root = mkdtempSync(join(tmpdir(), "hecue-module-"));
  try {
    writeFileSync(join(root, "add.cjs"), "module.exports = (a, b) => a + b;");
    writeFileSync(join(root, "sign.cjs"), "exports.identity = x => x;");
    writeFileSync(join(root, "index.mjs"), `
      import add from "./add.cjs";
      let calls = 0;
      export default async (a, b) => {
        if (process.permission.has("fs.write", process.cwd()) || process.permission.has("child") ||
            process.permission.has("worker") || ++calls !== 1) throw Error("Unexpected execution context");
        console.log("ordinary log output");
        return add(a, b);
      };
      export const echo = (text, values) => ({ text, values });
    `);
    const digest = manifest(root);
    for (const entry of ["index.mjs", "index.mjs", "add.cjs"]) {
      const reading = await observeModule({ ...check, entry }, root, signal, digest);
      expect(reading).toEqual({ result: "7" });
      expect(judgeModule(check, reading)).toBe(true);
      expect(judgeModule({ ...check, result: "6" }, reading)).toBe(false);
    }
    const text = "--flag $HOME * ' café\n";
    const named = { ...check, exportName: "echo", arguments: JSON.stringify([text, [null, false]]),
      result: JSON.stringify({ values: [null, false], text }) };
    expect(judgeModule(named, await observeModule(named, root, signal, digest))).toBe(true);
    const sign = { ...check, entry: "sign.cjs", exportName: "identity", arguments: "[-0]", result: "-0" };
    expect(judgeModule(sign, await observeModule(sign, root, signal, digest))).toBe(true);
    expect(manifest(root)).toBe(digest);
    await expect(observeModule(check, root, signal, "0".repeat(64))).rejects.toThrow("build drift");
    await expect(observeModule(check, root, AbortSignal.abort())).rejects.toThrow();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("preserving arguments checks nested values and options even when the return value is correct", async () => {
  const root = mkdtempSync(join(tmpdir(), "hecue-module-inputs-"));
  try {
    writeFileSync(join(root, check.entry), `
      export const copy = input => [...input.values].sort();
      export const inPlace = input => input.values.sort();
      export const changeOption = async (input, options) => {
        await Promise.resolve();
        delete options.enabled;
        return copy(input);
      };
    `);
    const args = { ...check, arguments: '[{"values":[2,1]},{"enabled":true}]', result: "[1,2]" };
    for (const exportName of ["copy", "inPlace", "changeOption"]) {
      const guarded: ModuleCheck = { ...args, exportName, preserveArguments: true };
      const reading = await observeModule(guarded, root, signal);
      expect(reading).toEqual({ result: args.result, argumentsUnchanged: exportName === "copy" });
      expect(judgeModule(guarded, reading)).toBe(exportName === "copy");
      const observed = { ...guarded, preserveArguments: false };
      expect(await observeModule(observed, root, signal)).toEqual(reading);
      expect(judgeModule(observed, reading)).toBe(true);
      expect(judgeModule({ ...observed, result: "[2,1]" }, reading)).toBe(false);
      expect(() => judgeModule(observed, { result: args.result })).toThrow("argument observation");
      expect(() => judgeModule(guarded, { result: args.result })).toThrow("argument observation");
      expect(() => judgeModule({ ...args, exportName }, reading)).toThrow("argument observation");
    }
    const ordinary = { ...args, exportName: "inPlace" };
    const reading = await observeModule(ordinary, root, signal);
    expect(reading).toEqual({ result: args.result });
    expect(judgeModule(ordinary, reading)).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("missing, throwing, interrupted and lossy exports cannot satisfy an expected null", async () => {
  const root = mkdtempSync(join(tmpdir(), "hecue-module-errors-"));
  try {
    writeFileSync(join(root, "index.mjs"), `
      export const valid = () => null;
      export const field = 1;
      export const reject = async () => { throw Error("rejected"); };
      export const broken = () => { throw Error("broken"); };
      export const lossy = () => NaN;
      export const unsupported = () => ({ missing: undefined });
      export const quit = () => { console.log('{"result":"null"}'); process.exit(0); };
    `);
    for (const [exportName, failure] of Object.entries({
      absent: "missing-export", toString: "missing-export", field: "not-callable", reject: "threw",
      broken: "threw", lossy: "non-json", unsupported: "non-json", quit: "no-result", valid: null,
    })) {
      const nullable = { ...check, exportName, result: "null" };
      const reading = await observeModule(nullable, root, signal);
      expect(reading).toEqual(failure ? { failure } : { result: "null" });
      expect(judgeModule(nullable, reading)).toBe(!failure);
    }
    writeFileSync(join(root, check.entry), "export default ;");
    expect(await observeModule(check, root, signal)).toEqual({ failure: "import-failed" });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("built TypeScript module results survive repair and independent evidence replay", async () => {
  const home = mkdtempSync(join(tmpdir(), "hecue-module-task-"));
  try {
    const root = join(home, "math");
    function project(name: string, op: string) {
      const dir = join(home, name);
      mkdirSync(dir);
      writeFileSync(join(dir, "index.ts"), "export default (a: number, b: number) => a " + op + " b;");
      return dir;
    }
    const plan = await createProject(home, "math", project("before", "-"), {
      projectId: "numbers", request: "Add two numbers.",
      files: ["index.ts"], writable: ["index.ts"], share: [],
      build: { entry: "index.ts", output: "out.cjs", format: "cjs", platform: "node" },
      checks: [{ ...check, entry: "out.cjs" }],
    });
    const granted = await append(root, plan, { type: "approved", grant: "local", expires: Date.now() + 120000 });
    const baseline = await perform(root, granted);
    await perform(root, baseline, { kind: "handoff", directory: project("after", "+") });
    const { state } = await load(root);
    expect(state.phase).toBe("finished");
    expect(state.receipts.map(r => r.review.evidence.map(e => e.outcome))).toEqual([
      ["met", "violated"], ["met", "met"],
    ]);
    for (const receipt of state.receipts) verifyProject(root, receipt, state.plan);
    const candidate = state.receipts[1]!;
    const file = join(root, candidate.review.task.attemptId, "evidence/add.json");
    const record = JSON.parse(readFileSync(file, "utf8"));
    expect(record.reading).toEqual({ result: "7" });
    record.reading.result = "8";
    writeFileSync(file, JSON.stringify(record));
    expect(() => verifyProject(root, candidate, state.plan)).toThrow("disagrees with project evidence");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("format comparisons use the unchanged original twice and preserve its evidence through repair", async () => {
  const home = mkdtempSync(join(tmpdir(), "hecue-reference-"));
  try {
    const root = join(home, "format");
    function sample(name: string, formatter: string) {
      const dir = join(home, name);
      mkdirSync(dir);
      writeFileSync(join(dir, "index.mjs"), "export default values => " + formatter);
      return dir;
    }
    const comparison = { ...check, expectation: "Keep separators when entries are removed.",
      arguments: '[[1,null,2]]', referenceArguments: "[[1,2]]", result: "", preserveArguments: true as const };
    const plan = await createProject(home, "format", sample("before", 'values.join("  |  ")'), {
      projectId: "lists", request: "Skip missing entries while preserving the original formatting.",
      files: ["index.mjs"], writable: ["index.mjs"], share: [], checks: [comparison],
    });
    const granted = await append(root, plan, { type: "approved", grant: "local", expires: Date.now() + 120000 });
    const baseline = await perform(root, granted);
    // A constant implementation must not be compared with itself.
    const constant = await perform(root, baseline, { kind: "handoff", directory: sample("constant", '"wrong"') });
    await perform(root, constant, { kind: "handoff", directory: sample("after", 'values.filter(x => x !== null).join("  |  ")') });
    const { state } = await load(root);
    expect(state.phase).toBe("finished");
    expect(state.receipts.map(r => r.review.evidence[0]!.outcome)).toEqual(["violated", "violated", "met"]);
    for (const receipt of state.receipts) verifyProject(root, receipt, state.plan);
    const candidate = state.receipts[2]!;
    const file = join(root, candidate.review.task.attemptId, "evidence/add.json");
    const record = JSON.parse(readFileSync(file, "utf8"));
    expect(record.reference).toEqual({ inputDigest: state.plan.inputDigest, result: '"1  |  2"', repeat: '"1  |  2"' });
    record.reference.repeat = '"1 | 2"';
    writeFileSync(file, JSON.stringify(record));
    expect(() => verifyProject(root, candidate, state.plan)).toThrow("original module reference");
  } finally { rmSync(home, { recursive: true, force: true }); }
});
