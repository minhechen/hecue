import assert from "node:assert/strict";
import { test } from "node:test";
import { reserve, settle, totals, type Charge, type Limit, type Usage } from "../packages/kernel/src/meter.ts";

const two: Limit = { maxCalls: 2 };
const sample: Usage = { inputTokens: 40, outputTokens: 10, cachedInputTokens: 30 };
const open = () => reserve([], "a", two);

test("a reservation holds a call before dispatch and unknown usage blocks new work", () => {
  assert.equal(totals([]).costMicros, 0);
  const held = open();
  assert.equal(totals(held).reserved, 1);
  assert.equal(totals(held).usageComplete, false);
  assert.throws(() => reserve(held, "b", two), /unresolved/);
  const interrupted = settle(held, "a", null, "unknown");
  const summary = totals(interrupted);
  assert.equal(summary.calls, 1);
  assert.equal(summary.unknown, 1);
  assert.equal(summary.costMicros, null);
  assert.equal(summary.usageComplete, false);
  assert.throws(() => reserve(interrupted, "b", two), /unresolved/);
  assert.throws(() => settle(interrupted, "a", null, "void"));
  const recovered = settle(interrupted, "a", sample, "settled");
  assert.equal(totals(recovered).usageComplete, true);
  assert.equal(totals(reserve(recovered, "b", two)).calls, 2);
});

test("the call cap counts failed attempts with measured usage and excludes confirmed preflight stops", () => {
  const denied = settle(open(), "a", null, "void");
  assert.equal(totals(denied).voided, 1);
  assert.equal(totals(denied).calls, 0);
  assert.equal(totals(denied).costMicros, 0);
  assert.throws(() => reserve(denied, "a", two), /[Dd]uplicate/);
  const failed = settle(reserve(denied, "b", two), "b", sample, "settled");
  const completed = settle(reserve(failed, "c", two), "c", sample, "settled");
  assert.throws(() => reserve(completed, "d", two), /[Cc]all limit/);
  assert.deepEqual(totals(completed), {
    calls: 2, settled: 2, reserved: 0, unknown: 0, voided: 1, usageComplete: true,
    inputTokens: 80, outputTokens: 20, cachedInputTokens: 60, totalTokens: 100, costMicros: null,
  });
});

test("the token threshold stops subsequent work without promising a maximum for one call", () => {
  const measured = settle(open(), "a", { inputTokens: 45, outputTokens: 5 }, "settled");
  assert.equal(totals(measured).cachedInputTokens, null);
  assert.equal(totals(measured).totalTokens, 50);
  for (const maxTokens of [1, 49, 50]) {
    assert.throws(() => reserve(measured, "b", { ...two, maxTokens }), /[Tt]oken/);
  }
  assert.equal(reserve(measured, "b", { ...two, maxTokens: 51 }).length, 2);
  for (const hardLimitMicros of [0, 1, 1000000]) {
    assert.throws(() => reserve([], "a", { ...two, hardLimitMicros }), /cannot be enforced/);
  }
});

test("invalid limits, token fields and imprecise totals cannot authorize another call", () => {
  for (const invalid of [-1, 0, 1.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => reserve([], "a", { maxCalls: invalid }));
    assert.throws(() => reserve([], "a", { ...two, maxTokens: invalid }));
  }
  assert.throws(() => reserve([], "a", { maxCalls: 4 }));
  assert.equal(reserve([], "a", { maxCalls: 3 }).length, 1);
  for (const bad of [
    { inputTokens: -1 }, { outputTokens: 2.5 }, { cachedInputTokens: 41 },
    { cachedInputTokens: -1 }, { outputTokens: Infinity }, { inputTokens: Number.MAX_SAFE_INTEGER },
  ]) {
    assert.throws(() => settle(open(), "a", { ...sample, ...bad }, "settled"));
  }
  assert.throws(() => settle(open(), "a", { inputTokens: 0, outputTokens: 0 }, "settled"));
  const full = settle(open(), "a", { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 0 }, "settled");
  assert.throws(() => settle(reserve(full, "b", two), "b", sample, "settled"));
});

test("ids are unique and a terminal record cannot be overwritten or withdrawn", () => {
  const held = open();
  assert.throws(() => reserve([], " ", two));
  assert.throws(() => settle(held, "missing", sample, "settled"));
  assert.throws(() => settle(held, "a", null, "settled"));
  assert.throws(() => settle(held, "a", sample, "void"));
  assert.throws(() => settle(held, "a", sample, "unknown"));
  assert.throws(() => settle(held, "a", null, JSON.parse('"reserved"')));
  const completed = settle(held, "a", sample, "settled");
  assert.throws(() => settle(completed, "a", sample, "settled"));
  assert.throws(() => settle(completed, "a", null, "void"));
  assert.throws(() => totals([...completed, ...completed]), /[Dd]uplicate/);
  assert.throws(() => totals([{ attemptId: "b", status: "other", usage: null } as unknown as Charge]));
  assert.throws(() => totals([{ attemptId: "b", status: "settled", usage: null }]));
});

test("snapshots do not mutate or retain writable references to caller data", () => {
  const held = open();
  const usage = { ...sample };
  const complete = settle(held, "a", usage, "settled");
  usage.outputTokens = 999;
  assert.equal(held[0]?.status, "reserved");
  assert.equal(complete[0]?.usage?.outputTokens, 10);
  assert.ok(Object.isFrozen(complete));
  assert.ok(Object.isFrozen(complete[0]));
  assert.ok(Object.isFrozen(complete[0]?.usage));
  const callerData = structuredClone(complete);
  const reserved = reserve(callerData, "b", two);
  assert.ok(!Object.isFrozen(callerData[0]));
  assert.ok(Object.isFrozen(reserved[0]?.usage));
  assert.ok(Object.isFrozen(totals(reserved)));
});
