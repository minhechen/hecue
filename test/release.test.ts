import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const script = new URL("../tools/release.mjs", import.meta.url);
const { releaseFiles, checkFiles } = await import(script.href);
const tarball = Buffer.from("test archive");
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const candidate = {
  version: "0.0.1", archiveSha256: digest(tarball), platform: "darwin", arch: "arm64", node: process.version,
  inputs: { files: 3, sha256: "a".repeat(64), path: "private-sentinel" }, lockSha256: "b".repeat(64),
  environment: { chromium: { browserVersion: "1" }, dependencies: { playwright: "2", extra: "private-sentinel" } },
  outputs: { "cli.mjs": "c".repeat(64) }, reserved: "private-sentinel", evidence: ["private-sentinel"],
};
const archive = "hecue-0.0.1.tgz";

test("a release uses the qualified archive and distinguishes a preview from a committed snapshot", () => {
  for (const commit of [null, "d".repeat(40)]) {
    const files = releaseFiles(candidate, tarball, commit, 1);
    assert.deepEqual([...files.keys()], [archive, "manifest.json", "SHA256SUMS"]);
    assert.deepEqual(files.get(archive), tarball);
    const manifest = files.get("manifest.json");
    assert.ok(!manifest.includes("private-sentinel"));
    const record = JSON.parse(manifest);
    assert.equal(record.source.commit, commit);
    assert.equal(record.source.kind, commit ? "commit" : "preview");
    assert.equal(record.archive.sha256, digest(tarball));
    assert.equal(record.archive.bytes, tarball.length);
    assert.equal(record.protocolVersion, 1);
    assert.equal(files.get("SHA256SUMS").toString(),
      digest(tarball) + "  " + archive + "\n" + digest(manifest) + "  manifest.json\n");
  }
  assert.throws(() => releaseFiles(candidate, Buffer.from("different"), null, 1), /Archive changed/);
  assert.throws(() => releaseFiles(candidate, tarball, null, undefined), /protocol/);
});

test("standard checksums work and private additions, edits, omissions and symlinks fail verification", t => {
  const dir = mkdtempSync(join(tmpdir(), "hecue public files "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files: Map<string, Buffer> = releaseFiles(candidate, tarball, null, 1);
  for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes);
  checkFiles(dir, files);
  if (process.platform === "darwin") {
    execFileSync("shasum", ["-a", "256", "-c", "SHA256SUMS"], { cwd: dir });
  }
  writeFileSync(join(dir, "report.json"), "{}");
  assert.throws(() => checkFiles(dir, files), /list differs/);
  unlinkSync(join(dir, "report.json"));
  for (const [name, bytes] of files) {
    const file = join(dir, name);
    writeFileSync(file, "changed");
    assert.throws(() => checkFiles(dir, files), /differs at/);
    unlinkSync(file);
    assert.throws(() => checkFiles(dir, files), /list differs/);
    symlinkSync("missing", file);
    assert.throws(() => checkFiles(dir, files), /ordinary/);
    unlinkSync(file);
    writeFileSync(file, bytes);
  }
  checkFiles(dir, files);
});
