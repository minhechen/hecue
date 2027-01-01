import assert from "node:assert/strict";
import {
  chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { manifest, restorePatch, snapshot } from "../tools/host/workspace.ts";
import { publishCandidate } from "../tools/runtime/stage.ts";

function prepare(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "hecue-stage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const input = join(root, "input");
  const source = join(root, "measured");
  mkdirSync(join(input, "src"), { recursive: true });
  writeFileSync(join(input, "src/app.js"), "render('old title')\n");
  writeFileSync(join(input, "src/theme.css"), "body { color: red }\n");
  writeFileSync(join(input, "index.html"), "<p>old</p>\n");
  writeFileSync(join(input, "locked"), "keep");
  const inputDigest = snapshot(input, source);
  writeFileSync(join(source, "index.html"), "<p>measured</p>\n");
  const sourceDigest = manifest(source);
  const proposal = {
    source, sourceDigest, input, inputDigest, directory: join(root, "candidate"),
    writable: ["src/app.js", "src/theme.css", "index.html"], signal: new AbortController().signal,
    replacements: [
      { path: "src/app.js", content: "render()\n" },
      { path: "src/theme.css", content: "body { color: teal }\n" },
    ],
  };
  const unchanged = () => {
    assert.deepEqual(readdirSync(root).sort(), ["input", "measured"]);
    assert.equal(manifest(input), inputDigest);
    assert.equal(manifest(source), sourceDigest);
  };
  return { root, proposal, unchanged };
}

test("managed multi-file publication pairs the exact build with a replayable cumulative patch", t => {
  const { root, proposal } = prepare(t);
  const { source, sourceDigest, input, inputDigest, directory, writable, replacements } = proposal;
  const digest = publishCandidate(proposal);
  assert.deepEqual(readdirSync(directory).sort(), ["build", "change.patch", "evidence"]);
  const build = join(directory, "build");
  assert.equal(manifest(build), digest);
  for (const { path, content } of replacements) assert.equal(readFileSync(join(build, path), "utf8"), content);
  assert.equal(readFileSync(join(build, "index.html"), "utf8"), "<p>measured</p>\n");
  assert.equal(readFileSync(join(build, "locked"), "utf8"), "keep");
  const replay = join(root, "replay");
  restorePatch(input, join(directory, "change.patch"), replay, digest, writable);
  assert.equal(manifest(replay), digest);
  assert.throws(() => publishCandidate(proposal), /already exists/);
  assert.equal(manifest(build), digest);
  assert.equal(manifest(input), inputDigest);
  assert.equal(manifest(source), sourceDigest);
});

test("a bad last replacement rejects the batch before creating a private stage", t => {
  const { proposal, unchanged } = prepare(t);
  const first = proposal.replacements[0]!;
  const second = proposal.replacements[1]!;
  for (const last of [
    { ...second, path: "locked" }, { ...second, path: first.path },
    { ...second, content: "body { color: red }\n" }, { ...second, content: " " },
    { ...second, content: "\uD800" }, { ...second, content: "a\0b" },
    { ...second, content: "x".repeat(512 * 1024 + 1) },
  ]) {
    let inspected = false;
    const checked = { path: last.path, get content() { unchanged(); inspected = true; return last.content; } };
    assert.throws(() => publishCandidate({ ...proposal, replacements: [first, checked] }),
      /Out-of-scope|Duplicate|Invalid project/);
    assert.equal(inspected, true);
    unchanged();
  }
  for (const replacements of [undefined, []]) {
    assert.throws(() => publishCandidate({ ...proposal, replacements }), /replacement count/);
    unchanged();
  }
});

test("failed patch freezing cleans private files and preserves the previous measured build", t => {
  const { proposal, unchanged } = prepare(t);
  const revert = [{ path: "index.html", content: "<p>old</p>\n" }];
  assert.throws(() => publishCandidate({ ...proposal, replacements: revert }), /no change/);
  unchanged();
  assert.throws(() => publishCandidate({ ...proposal, sourceDigest: proposal.inputDigest }), /source changed/);
  assert.throws(() => publishCandidate({ ...proposal, inputDigest: proposal.sourceDigest }), /source changed/);
  assert.throws(() => publishCandidate({ ...proposal, signal: AbortSignal.abort(new Error("Canceled")) }), /Canceled/);
  unchanged();
});

test("a second-file write failure leaves no partial candidate or patch", { skip: process.getuid?.() === 0 || process.platform === "win32" }, t => {
  const { root, proposal } = prepare(t);
  chmodSync(join(proposal.source, "src/theme.css"), 0o400);
  const sourceDigest = manifest(proposal.source);
  assert.throws(() => publishCandidate({ ...proposal, sourceDigest }), /EACCES|EPERM/);
  assert.deepEqual(readdirSync(root).sort(), ["input", "measured"]);
  assert.equal(manifest(proposal.input), proposal.inputDigest);
  assert.equal(manifest(proposal.source), sourceDigest);
});
