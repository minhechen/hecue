import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePlan, parseProject, type ModuleCheck } from "@hecue/contracts";
import { judgeModule } from "../tools/project/node.ts";
import { projectPlan } from "../tools/project/plan.ts";

const check: ModuleCheck = {
  id: "merge", kind: "module", entry: "index.mjs", exportName: "merge",
  expectation: "Keep the original item order and count.",
  arguments: '[[1], [2]]', result: '{"items":[1,2],"size":2}',
};
const spec = {
  projectId: "lists", request: "Merge two lists.",
  files: [check.entry], writable: [check.entry], share: [check.entry], checks: [check],
};

test("module inputs are bounded JSON data in both a recipe and a replayed plan", () => {
  const plan = projectPlan("lists", "0".repeat(64), parseProject(spec));
  assert.deepEqual(plan.criteria[0]!.reviewerIds, ["module-observer"]);
  assert.deepEqual(parsePlan(plan), plan);
  for (const change of [
    { exportName: "" }, { exportName: "a.b" }, { exportName: "fn()" }, { exportName: "a".repeat(129) },
    { entry: "../index.mjs" }, { entry: "other.js" }, { arguments: [] }, { arguments: "{}" },
    { arguments: "[1,]" }, { arguments: "[1e999]" }, { arguments: "[9007199254740993]" },
    { result: null }, { result: "undefined" }, { result: '{"value":1e999}' },
    { result: " ".repeat(16385) + "1" }, { stdout: "ignored" }, { verdict: "met" },
  ]) {
    const checks = [{ ...check, ...change }];
    assert.throws(() => parseProject({ ...spec, checks }), TypeError);
    assert.throws(() => parsePlan({ ...plan, project: { ...plan.project, checks } }), TypeError);
  }
});

test("the host compares complete JSON values independently of object key order", () => {
  assert.equal(judgeModule(check, { result: '{ "size": 2.0, "items": [1, 2] }' }), true);
  for (const result of ['{"size":2,"items":[2,1]}', '{"items":[1,2]}', '{"size":"2","items":[1,2]}',
    '{"items":[1,2],"size":2,"extra":null}', "null", "false"]) {
    assert.equal(judgeModule(check, { result }), false);
  }
  const nullable = { ...check, result: "null" };
  assert.equal(judgeModule(nullable, { result: "null" }), true);
  for (const failure of ["missing-export", "not-callable", "threw", "import-failed", "non-json", "no-result"]) {
    assert.equal(judgeModule(nullable, { failure }), false);
  }
});

test("invalid or self-assessed module observations cannot be replayed", () => {
  assert.throws(() => judgeModule({ ...check, arguments: "null" }, { result: check.result }), /JSON array/);
  assert.throws(() => judgeModule({ ...check, result: "undefined" }, { failure: "threw" }), /Invalid module/);
  for (const value of [null, {}, [], { failure: "passed" }, { result: false }, { result: "not-json" },
    { result: "[1e500]" }, { result: " ".repeat(128 * 1024) + "0" },
    { result: check.result, failure: "threw" }, { result: check.result, outcome: "met" }]) {
    assert.throws(() => judgeModule(check, value), /Invalid module/);
  }
});
