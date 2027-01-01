import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { manifest } from "../tools/host/workspace.ts";
import { sha } from "../tools/runtime/evidence.ts";
import { blind, validateScore } from "../tools/study/blind.ts";

const goal = "Print the total.  ";
const checks = [{ id: "sum", pass: false }, { id: "zero", pass: true }];

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "hecue-blind-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "original"), request = join(dir, "goal.txt");
  const rubric = join(dir, "rubric.json"), root = join(dir, "study");
  mkdirSync(source);
  writeFileSync(join(source, "sum.js"), "console.log(1)");
  writeFileSync(request, goal + "\r\n");
  writeFileSync(rubric, JSON.stringify({ cases: checks.map(c => c.id) }));
  const seal = (count = "2", target = root) =>
    blind(["seal", target, source, request, rubric, count, "--approve"]);
  const missing = () => blind(["pack", root, "--missing", "--approve"]);
  const lock = () => blind(["lock", root]);
  const report = () => blind(["report", root]);
  return { source, request, rubric, root, seal, missing, lock, report };
}

test("blind scores count individual findings and reject missing, duplicate or mismatched evidence", () => {
  const build = sha("source"), seal = sha("rubric");
  const input = { build, seal, checks };
  assert.deepEqual(validateScore(input, build, seal, 2), {
    ids: ["sum", "zero"], reading: { build, passed: 1, total: 2, accepted: false },
  });
  for (const bad of [
    null, { ...input, build: sha("other") }, { ...input, seal: sha("new") }, { ...input, checks: [checks[0]] },
    { ...input, checks: [checks[0], checks[0]] }, { ...input, checks: [checks[0], { id: " ", pass: true }] },
    { ...input, checks: [checks[0], { id: "zero", pass: "true" }] }, { ...input, checks: [null, checks[1]] },
  ]) assert.throws(() => validateScore(bad, build, seal, 2));
});

test("sealing and packing need explicit authorization and preserve the frozen inputs", async t => {
  const { root, source, request, rubric, seal, missing } = fixture(t);
  await assert.rejects(blind(["seal", root, source, request, rubric, "2"]));
  for (const count of ["0", "2.5", "1000001", "NaN"]) await assert.rejects(seal(count));
  await assert.rejects(seal("2", join(source, "study")));
  await assert.rejects(blind(["seal", root, source, request, join(source, "sum.js"), "2", "--approve"]), /separate/);
  assert.equal(existsSync(root), false);
  const initial = await seal();
  assert.ok("input" in initial);
  assert.equal(initial.input, manifest(source));
  const file = join(root, "protocol.json");
  assert.equal(initial.commitment, sha(readFileSync(file)));
  assert.equal(JSON.parse(readFileSync(file, "utf8")).request, sha(goal));
  await assert.rejects(seal());
  await assert.rejects(blind(["pack", root, "--missing"]));
  for (const item of [request, rubric, join(source, "sum.js")]) {
    const original = readFileSync(item);
    writeFileSync(item, "changed");
    await assert.rejects(missing());
    writeFileSync(item, original);
    assert.deepEqual(readdirSync(root), ["protocol.json"]);
  }
});

test("a missing delivery stays missing even if the original passes and cannot be quietly rescored", async t => {
  const { root, source, seal, missing, lock, report } = fixture(t);
  await seal();
  const packed = await missing();
  assert.ok("packetIds" in packed);
  assert.equal(packed.packetIds.length, 1);
  const id = packed.packetIds[0]!;
  assert.equal(manifest(join(root, "packets", id)), manifest(source));
  await assert.rejects(missing());
  await assert.rejects(lock());
  const file = join(root, "scores", id + ".json");
  const record = { build: manifest(source), seal: packed.seal, checks: checks.map(c => ({ ...c, pass: true })) };
  writeFileSync(file, JSON.stringify(record));
  await assert.rejects(report());
  const locked = await lock();
  assert.ok("locked" in locked && locked.locked);
  assert.equal("baseline" in locked, false);
  await assert.rejects(lock());
  const revealed = await report();
  assert.ok("baseline" in revealed);
  assert.equal(revealed.status, "missing");
  assert.equal(revealed.baseline.accepted, true);
  assert.equal(revealed.revised, null);
  assert.equal(revealed.humanAcceptance, "pending");
  assert.equal(revealed.releaseApproved, false);
  assert.equal(revealed.commitment, locked.commitment);
  assert.deepEqual(await report(), revealed);
  const key = join(root, "private.json"), prior = readFileSync(key);
  writeFileSync(key, Buffer.concat([prior, Buffer.from("\n")]));
  await assert.rejects(report());
  writeFileSync(key, prior);
  writeFileSync(file, JSON.stringify({ ...record, checks }));
  await assert.rejects(report());
  writeFileSync(file, JSON.stringify(record));
  const metadata = join(root, "packets", id, ".git");
  writeFileSync(metadata, "Unexpected metadata");
  await assert.rejects(report(), /metadata/);
  rmSync(metadata);
  writeFileSync(join(root, "packets", id, "sum.js"), "console.log(2)");
  await assert.rejects(report());
});

test("losing either part of the blind lock prevents rescoring or reporting", async t => {
  const { root, source, seal, missing, lock, report } = fixture(t);
  await seal();
  const packed = await missing();
  assert.ok("packetIds" in packed);
  const file = join(root, "scores", packed.packetIds[0] + ".json");
  const original = { build: manifest(source), seal: packed.seal, checks };
  writeFileSync(file, JSON.stringify(original));
  const initial = await lock();
  assert.ok("locked" in initial);
  const checkpoint = join(root, "checkpoint.json"), saved = readFileSync(checkpoint);
  assert.deepEqual(JSON.parse(saved.toString()), { commitment: initial.commitment });
  rmSync(checkpoint);
  await assert.rejects(report(), /checkpoint/);
  await assert.rejects(lock(), /already/);
  writeFileSync(checkpoint, saved);
  rmSync(join(root, "lock.json"));
  writeFileSync(file, JSON.stringify({ ...original, checks: checks.map(row => ({ ...row, pass: true })) }));
  await assert.rejects(lock(), /already/);
  await assert.rejects(report(), /incomplete/);
  assert.deepEqual(readFileSync(checkpoint), saved);
});

test("historical single-file blind locks replay without rewriting the private assignment", async t => {
  const { root, source, seal, missing, report } = fixture(t);
  await seal();
  const packed = await missing();
  assert.ok("packetIds" in packed);
  const key = join(root, "private.json"), scores = join(root, "scores");
  const legacy = JSON.parse(readFileSync(key, "utf8"));
  delete legacy.checkpoint;
  writeFileSync(key, JSON.stringify(legacy));
  writeFileSync(join(scores, packed.packetIds[0] + ".json"), JSON.stringify({ build: manifest(source), seal: packed.seal, checks }));
  const old = { key: sha(readFileSync(key)), scores: manifest(scores) };
  writeFileSync(join(root, "lock.json"), JSON.stringify(old));
  const prior = manifest(root);
  const result = await report();
  assert.ok("baseline" in result);
  assert.equal(result.commitment, sha(JSON.stringify(old)));
  assert.equal(manifest(root), prior);
});
