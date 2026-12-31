import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { freezePatch, manifest, restorePatch, snapshot } from "../tools/host/index.ts";

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "hecue-workspace-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const original = join(root, "source");
  mkdirSync(join(original, "src"), { recursive: true });
  const path = "src/content.txt";
  writeFileSync(join(original, path), "original\n");
  writeFileSync(join(original, "other"), "unchanged");
  return {
    original, path, base: join(root, "base"), candidate: join(root, "candidate"),
    patch: join(root, "review.patch"), restored: join(root, "restored"),
  };
}

test("R1 a working copy preserves local edits, excludes Git and refuses extra changes", t => {
  const { original, path, base, candidate, patch } = workspace(t);
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: original, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  git("init", "-q");
  git("add", path);
  writeFileSync(join(original, path), "work in progress");
  const status = git("status", "--porcelain");
  assert.match(status, /AM src\/content.txt/);
  assert.match(status, /\?\? other/);
  const digest = snapshot(original, base);
  assert.equal(snapshot(base, candidate), digest);
  assert.equal(existsSync(join(candidate, ".git")), false);
  assert.equal(readFileSync(join(candidate, path), "utf8"), "work in progress");
  writeFileSync(join(candidate, path), "candidate");
  writeFileSync(join(candidate, "other"), "outside scope");
  assert.throws(() => freezePatch(base, candidate, [path], patch), /Out-of-scope/);
  assert.equal(existsSync(patch), false);
  assert.equal(manifest(original), digest);
  assert.equal(manifest(base), digest);
  assert.equal(git("status", "--porcelain"), status);
});

test("R2 no patch, mode changes, new files and binary changes are rejected", t => {
  const { original, path, candidate, patch } = workspace(t);
  snapshot(original, candidate);
  const freeze = () => freezePatch(original, candidate, [path], patch);
  assert.throws(freeze, /no change/);
  writeFileSync(join(candidate, path), Buffer.from([0, 1]));
  assert.throws(freeze, /UTF-8/);
  chmodSync(join(candidate, path), 0o755);
  assert.throws(freeze, /mode/);
  writeFileSync(join(candidate, "extra"), "unapproved");
  assert.throws(freeze, /addition/);
  assert.equal(existsSync(patch), false);
});

test("independent handoff restores exactly the frozen bytes, including a missing trailing newline", t => {
  const { original, path, base, candidate, patch, restored } = workspace(t);
  snapshot(original, base);
  snapshot(base, candidate);
  writeFileSync(join(candidate, path), "a\nsecond line\nfinal");
  writeFileSync(join(candidate, "other"), "other change\n");
  const expected = freezePatch(base, candidate, [path, "other"], patch);
  assert.match(readFileSync(patch, "utf8"), /--- a\/src\/content.txt\n\+\+\+ b\/src\/content.txt/);
  assert.equal(expected, manifest(candidate));
  assert.throws(() => restorePatch(original, patch, restored, manifest(original)), /manifest/);
  assert.equal(existsSync(restored), false);
  restorePatch(original, patch, restored, expected);
  assert.equal(manifest(restored), expected);
  assert.throws(() => restorePatch(original, patch, restored, expected), /new destination/);
  writeFileSync(join(base, "other"), "edited");
  assert.throws(() => restorePatch(base, patch, restored + "-other", expected), /drift/);
  assert.equal(existsSync(restored + "-other"), false);
});

test("links and overlapping destinations cannot enter synthetic copies or patches", t => {
  const { original, candidate, path, patch } = workspace(t);
  assert.throws(() => snapshot(original, join(original, "nested")), /overlaps/);
  snapshot(original, candidate);
  symlinkSync(join(original, "other"), join(candidate, "link"));
  assert.throws(() => freezePatch(original, candidate, [path], patch), /links/);
  assert.throws(() => snapshot(candidate, patch), /links/);
  assert.equal(existsSync(patch), false);
});
