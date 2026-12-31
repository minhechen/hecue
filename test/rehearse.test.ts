import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseReview } from "@hecue/contracts";
import { assess } from "@hecue/kernel";

const entry = fileURLToPath(new URL("../tools/rehearse.ts", import.meta.url));
function run(...args: string[]) {
  return spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", timeout: 10000 });
}

test("the terminal explains real file defects and the limits of synthetic checks", () => {
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Synthetic rehearsal only/);
  assert.match(result.stdout, /PENDING +original .*F1.file passed, U1 pending/);
  assert.match(result.stdout, /FAILED +preview/);
  assert.match(result.stdout, /FAILED +wrong-project/);
  assert.match(result.stdout, /PASSED +persisted/);
  assert.match(result.stdout, /FAILED +lost/);
  assert.match(result.stdout, /PENDING +unobserved/);
});

test("a captured packet replays from disk with the same decision and an explicit exit code", t => {
  const dir = mkdtempSync(join(tmpdir(), "hecue-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "review.json");
  const result = run("--json");
  assert.equal(result.status, 0, result.stderr);
  const cases = JSON.parse(result.stdout);
  assert.equal(cases.length, 6);
  for (const { review, decision } of cases) {
    assert.deepEqual(assess(parseReview(review)), decision);
    assert.equal(decision.mode, "rehearsal");
  }
  for (const [index, code] of [[0, 3], [1, 1], [3, 0]] as const) {
    writeFileSync(file, JSON.stringify(cases[index].review));
    const replay = run("--review", file);
    assert.equal(replay.status, code, replay.stderr);
    assert.deepEqual(JSON.parse(replay.stdout), cases[index].decision);
  }
  for (const malformed of ["{invalid", "{}", JSON.stringify(cases[0].decision)]) {
    writeFileSync(file, malformed);
    const replay = run("--review", file);
    assert.equal(replay.status, 2);
    assert.equal(replay.stdout, "");
    assert.ok(replay.stderr);
  }
  assert.equal(run("--publish").status, 2);
});
