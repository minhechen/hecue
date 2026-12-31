import assert from "node:assert/strict";
import { test } from "node:test";
import { compareHostSample } from "../tools/host/compatibility.ts";

const binding = {
  projectId: "one", taskId: "task", candidateId: "proposal", buildId: "build",
  attemptId: "attempt", environmentId: "test", revision: 1,
};
const observation = {
  ...binding, id: "receipt", method: "artifact", sourceId: "file", reviewerId: "observer",
  criterionId: "item", outcome: "met", detail: "The fixture value matches the reference.",
};
const reference = {
  protocolVersion: 1, mode: "rehearsal",
  task: {
    ...binding, request: "Save the value.", writerId: "writer",
    criteria: [{ id: "item", expectation: "Saved", method: "artifact", required: true, reviewerIds: ["observer"] }],
  },
  evidence: [observation],
};
const sample = {
  version: "probe-1", isolation: true, cancellation: true,
  usage: { inputTokens: 10, outputTokens: 4 }, packet: JSON.parse(JSON.stringify(reference)),
};

test("P1 a second transport preserves passed, failed and pending decisions without enabling support", () => {
  for (const [expected, evidence] of [
    ["passed", [observation]], ["failed", [{ ...observation, outcome: "violated" }]], ["pending", []],
  ] as const) {
    const packet = { ...reference, evidence };
    const result = compareHostSample(packet, { ...sample, packet: JSON.parse(JSON.stringify(packet)) }, "probe-1");
    assert.deepEqual(result.gaps, []);
    assert.equal(result.decision.status, expected);
    assert.equal(result.productionSupport, false);
  }
});

test("P1 the compatibility probe reports missing capabilities and refuses altered evidence", () => {
  const unsupported = {
    ...sample, isolation: false, cancellation: false, usage: null,
    packet: { ...reference, evidence: [] },
  };
  assert.deepEqual(compareHostSample(reference, unsupported, "probe-2").gaps,
    ["version", "isolation", "cancellation", "usage", "evidence", "decision"]);
  const packet = { ...reference, evidence: [{ ...observation, detail: "Altered description." }] };
  assert.deepEqual(compareHostSample(reference, { ...sample, packet }, "probe-1").gaps, ["evidence"]);
  assert.throws(() => compareHostSample(reference, { ...sample, packet: { ...packet, protocolVersion: 2 } }, "probe-1"));
});

test("zero or unrepresentable usage does not count as a measured model invocation", () => {
  for (const usage of [{ inputTokens: 0, outputTokens: 0 }, { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 1 }]) {
    assert.deepEqual(compareHostSample(reference, { ...sample, usage }, "probe-1").gaps, ["usage"]);
  }
});
