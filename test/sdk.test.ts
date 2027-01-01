import assert from "node:assert/strict";
import { test } from "node:test";
import { readReport } from "../tools/sdk.ts";

const sample = {
  protocolVersion: 1, mode: "rehearsal", taskId: "poster", phase: "review",
  builds: [{ buildId: "a", status: "failed" }, { buildId: "b", status: "pending" }],
};

test("the display summary never shares state or permissions with a report", () => {
  const source = structuredClone({ ...sample, permissions: { release: true } });
  const summary = readReport(source);
  source.builds[0]!.status = "passed";
  assert.deepEqual(summary, sample);
  assert.throws(() => Object.assign(summary, { phase: "approved" }), TypeError);
  assert.throws(() => Object.assign(summary.builds[1]!, { status: "passed" }), TypeError);
  assert.throws(() => Reflect.apply(Array.prototype.pop, summary.builds, []), TypeError);
  assert.deepEqual(summary, sample);
});

test("the reader rejects incompatible records and unknown verdicts", () => {
  assert.throws(() => readReport({ ...sample, protocolVersion: 2 }), /protocol/);
  assert.throws(() => readReport({ ...sample, mode: "live" }), /rehearsal/);
  assert.throws(() => readReport({ ...sample, builds: [{ buildId: "x", status: "ok" }] }), /build status/);
  assert.throws(() => readReport({ ...sample, taskId: "" }), /identifier/);
  assert.throws(() => readReport({ ...sample, builds: [null] }), /record/);
});

test("a historical build cannot stand in for current task status", () => {
  const reported = {
    ...sample, mode: "project", phase: "canceled", status: "pending",
    grant: { model: true }, releaseApproved: true,
    builds: [{ buildId: "b", status: "passed", authorize: true }],
  };
  const result = readReport(reported);
  assert.deepEqual(result, { protocolVersion: 1, taskId: "poster", mode: "project", phase: "canceled",
    status: "pending", builds: [{ buildId: "b", status: "passed" }] });
  assert.throws(() => readReport({ ...reported, phase: "approved" }), /phase/);
  assert.throws(() => readReport({ ...reported, status: "approved" }), /task status/);
  assert.throws(() => readReport({ ...reported, taskId: "one\ntwo" }), /identifier/);
  assert.throws(() => readReport({ ...reported, builds: new Array(2) }), /record/);
  assert.equal(Reflect.set(result, "releaseApproved", true), false);
  assert.equal(Reflect.set(result.builds[0]!, "status", "failed"), false);
  assert.equal(Reflect.set(result.builds, 0, null), false);
  assert.equal(reported.builds[0]!.status, "passed");
});

test("latestOnly filters by recorded order after validating every build", () => {
  const builds = [{ buildId: "z", status: "failed" }, { buildId: "a", status: "passed", grant: true }];
  const input = { ...sample, status: "pending", builds };
  const result = readReport(input, { latestOnly: true });
  assert.deepEqual(result, { ...input, builds: [{ buildId: "a", status: "passed" }] });
  assert.deepEqual(readReport(input, { latestOnly: false }), readReport(input));
  assert.equal(readReport(input).builds.length, 2);
  assert.deepEqual(readReport({ ...sample, builds: [] }, { latestOnly: true }).builds, []);
  assert.equal("status" in readReport(sample, { latestOnly: true }), false);
  builds[1]!.status = "pending";
  assert.equal(result.builds[0]!.status, "passed");
  for (const item of [result, result.builds, result.builds[0]]) assert(Object.isFrozen(item));
  for (const records of [[null, builds[1]], [{ buildId: "a", status: "ok" }, builds[1]], [, builds[1]]]) {
    assert.throws(() => readReport({ ...sample, builds: records }, { latestOnly: true }), /Invalid/);
  }
  assert.throws(() => Reflect.apply(readReport, null, [input, { latestOnly: "false" }]), /latestOnly/);
});
