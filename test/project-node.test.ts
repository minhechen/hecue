import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { NodeCheck } from "@hecue/contracts";
import { runProcess } from "../tools/host/process.ts";
import { judgeNode, observeNode } from "../tools/project/node.ts";

const expected = { stdout: "", stderr: "Missing name\n", exitCode: 2 };
const check: NodeCheck = {
  kind: "node", id: "name", expectation: "Report an omitted name on stderr.",
  entry: "cli.js", args: [], stdin: "", ...expected,
};

test("CLI verdicts compare both complete streams and the actual process exit", () => {
  assert.equal(judgeNode(check, expected), true);
  assert.equal(judgeNode(check, { ...expected, exitCode: 0 }), false);
  assert.equal(judgeNode(check, { ...expected, stderr: "Missing name" }), false);
  assert.equal(judgeNode(check, { ...expected, stdout: "Unexpected\n" }), false);
});

test("strict CLI decoding distinguishes invalid byte sequences from a literal replacement character", async () => {
  const run = (program: string) => runProcess({
    file: process.execPath, args: ["-e", program], cwd: process.cwd(),
    env: {}, input: "", timeoutMs: 5_000, strictUtf8: true,
  });
  for (const stream of ["stdout", "stderr"] as const) {
    await assert.rejects(run(`process.${stream}.write(Buffer.from([255]))`), /Invalid UTF-8/);
    const result = await run(`process.${stream}.write("\uFFFD")`);
    assert.equal(result[stream], "\uFFFD");
  }
});

test("incomplete, oversized and self-assessed CLI readings cannot be replayed", () => {
  for (const invalid of [
    null, [], {}, { stderr: expected.stderr, exitCode: 2 }, { ...expected, stdout: false },
    { ...expected, stdout: "é".repeat(65_537) }, { ...expected, verdict: "passed" },
    { ...expected, stderr: "\udc00" },
    { ...expected, stderr: "sandbox-exec: sandbox_apply: Operation not permitted\n" },
    ...[null, true, "2", 1.2, -1, 256].map(exitCode => ({ ...expected, exitCode })),
  ]) assert.throws(() => judgeNode(check, invalid), /Invalid Node observation/);
});

test("cancellation, source drift and an unavailable CLI are blocked before launch", async t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-node-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { signal } = new AbortController();
  await assert.rejects(observeNode(check, root, AbortSignal.abort()), { name: "AbortError" });
  await assert.rejects(observeNode(check, root, signal), /Missing Node entry/);
  await assert.rejects(observeNode({ ...check, entry: "../cli.js" }, root, signal), /project-relative/);
  writeFileSync(join(root, "cli.js"), "console.log(1)");
  await assert.rejects(observeNode(check, root, signal, "0".repeat(64)), /build drift/);
});
