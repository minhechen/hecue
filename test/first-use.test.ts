import assert from "node:assert/strict";
import { test } from "node:test";
import { rehearseFirstUse } from "../examples/first-use.ts";

const limit = 60_000;
const group = Array.from({ length: 5 }, (_, i) => ({
  id: String(i), elapsedMs: limit, assisted: false, outcome: "original" as const,
}));
const four = group.slice(0, 4);
const last = group[4]!;

test("the proposed deadline includes the last millisecond, but excludes late and assisted saves", () => {
  assert.equal(rehearseFirstUse(group, limit).successes, 5);
  assert.equal(rehearseFirstUse(group, limit - 1).successes, 0);
  const result = rehearseFirstUse([...four, { ...last, assisted: true }], limit);
  assert.deepEqual(result, { successes: 4, mistakes: 0, remaining: 0, status: "passed" });
});

test("four unaided successes cannot offset a mistaken completion", () => {
  for (const outcome of ["declared-no-file", "declared-wrong-file"] as const) {
    const mistake = { ...last, outcome };
    assert.equal(rehearseFirstUse([mistake], limit).status, "failed");
    assert.deepEqual(rehearseFirstUse([...four, mistake], limit), {
      successes: 4, mistakes: 1, remaining: 0, status: "failed",
    });
  }
});

test("incomplete groups stay pending and duplicate sessions cannot fill the gap", () => {
  assert.equal(rehearseFirstUse(four, limit).status, "pending");
  assert.throws(() => rehearseFirstUse([...four, four[0]!], limit), RangeError);
  assert.throws(() => rehearseFirstUse(group, 0), RangeError);
  assert.throws(() => rehearseFirstUse([{ ...last, elapsedMs: -1 }], limit), RangeError);
  const incomplete = { ...last, outcome: "timeout" as const };
  const dropout = { ...group[3]!, outcome: "abandoned" as const };
  assert.equal(rehearseFirstUse([...group.slice(0, 3), dropout, incomplete], limit).status, "failed");
});
