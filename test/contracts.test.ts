import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGrantCheck, parseProject, parseReview } from "@hecue/contracts";

const binding = {
  projectId: "library", taskId: "task-1", buildId: "b1", attemptId: "a1",
  revision: 1, candidateId: "v1", environmentId: "local",
};
const check = {
  id: "F1", method: "artifact", required: true, reviewerIds: ["observer"],
  expectation: "The original is saved.",
};
const input = {
  protocolVersion: 1, mode: "rehearsal",
  task: { ...binding, request: "Save the original.", writerId: "dev", criteria: [check] },
  evidence: [{ ...binding, id: "obs", reviewerId: "observer", method: "artifact",
    sourceId: "file", criterionId: "F1", outcome: "met", detail: "File verified." }],
};

test("the versioned review accepts JSON and rejects protocol drift without coercion", () => {
  assert.deepEqual(parseReview(JSON.parse(JSON.stringify(input))), input);
  for (const change of [
    { protocolVersion: 2 }, { protocolVersion: "1" }, { mode: "live" },
    { decision: "passed" }, { evidence: null },
  ]) assert.throws(() => parseReview({ ...input, ...change }), TypeError);
  assert.throws(() => parseReview(null), TypeError);
});

test("task identifiers, criteria and provenance are required and typed", () => {
  for (const change of [
    { taskId: "" }, { revision: 0 }, { revision: 1.5 }, { request: "   " },
    { criteria: [{ ...check, reviewerIds: [] }] },
    { criteria: [{ ...check, reviewerIds: ["observer", "observer"] }] },
    { criteria: [check, check] }, { criteria: [{ ...check, required: "true" }] },
  ]) assert.throws(() => parseReview({ ...input, task: { ...input.task, ...change } }), TypeError);
  for (const change of [
    { sourceId: undefined }, { buildId: "" }, { method: "unspecified" },
    { reviewerId: null }, { outcome: "success" }, { detail: " " }, { ok: true },
  ]) assert.throws(() => parseReview({ ...input, evidence: [{ ...input.evidence[0], ...change }] }), TypeError);
});

test("the authorization exercise requires a complete grant and request", () => {
  assert.throws(() => parseGrantCheck({ ...input, grant: {} }), TypeError);
});

test("duplicate receipts are idempotent but conflicting reuse is invalid", () => {
  const first = input.evidence[0]!;
  const reordered = Object.fromEntries(Object.entries(first).reverse());
  const duplicate = { ...input, evidence: [first, reordered] };
  assert.deepEqual(parseReview(duplicate), input);
  assert.throws(() => parseReview({ ...input, evidence: [first, { ...first, outcome: "violated" }] }),
    /Conflicting evidence/);
});

test("listText admits only normalized nonempty records within the browser observation bound", () => {
  const parse = (equals: string) => parseProject({
    projectId: "rows", files: ["index.html"], writable: ["index.html"], share: [],
    request: "Keep the activity history in order.", checks: [{
      id: "history", entry: "index.html", kind: "web", width: 390, height: 844, actions: [],
      expectation: "Records remain visible.", assertion: { selector: "ol", property: "listText", equals },
    }],
  });
  const history = (length: number) => Array.from({ length }, (_, i) => "Entry " + (i % 3)).join("\n");
  for (const length of [1, 2, 511, 512]) assert.equal(parse(history(length)).checks.length, 1);
  for (const value of ["", "  ", "A\n", "A\n\nB", "C\tD", "E  F", "X\r\nY", history(513), history(700)]) {
    assert.throws(() => parse(value), /normalized line/);
  }
});
