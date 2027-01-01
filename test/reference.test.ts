import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProject, type ModuleCheck } from "@hecue/contracts";
import { projectPlan } from "../tools/project/plan.ts";
import { refinePlan } from "../tools/project/design.ts";
import { resolveReference } from "../tools/project/reference.ts";

const entry = "format.js", request = "Drop missing values. Do not mutate inputs.";
const digest = "c".repeat(64);
const scope = { projectId: "demo", request, files: [entry], writable: [entry], share: [entry] };
const check: ModuleCheck = { entry, kind: "module", id: "drop", exportName: "format",
  expectation: "Preserve formatting.", arguments: "[[1,null]]", result: "", referenceArguments: "[[1]]" };

test("original-output comparisons require unambiguous and repeatable evidence", () => {
  const read = (changes: Partial<ModuleCheck>) => parseProject({ ...scope, checks: [{ ...check, ...changes }] });
  read({});
  for (const invalid of [{ result: "1" }, { referenceArguments: "{}" }, { referenceArguments: "[2e500]" }]) {
    assert.throws(() => read(invalid));
  }
  const reference = { inputDigest: digest, result: '"1  "', repeat: '"1  "' };
  const literal = resolveReference(check, reference, digest);
  assert.equal(literal.result, reference.result);
  assert.equal(literal.referenceArguments, undefined);
  for (const invalid of [undefined, null, { ...reference, repeat: '"1 "' }, { ...reference, extra: true },
    { ...reference, inputDigest: "f".repeat(64) }, { ...reference, result: "NaN", repeat: "NaN" }]) {
    assert.throws(() => resolveReference(check, invalid, digest));
  }
  assert.throws(() => resolveReference(literal, reference, digest));
});

test("original behavior alone cannot stand in for a new outcome, even with a non-mutation request", () => {
  const mapped = projectPlan("trial", digest, { ...scope, checks: [] },
    { includesPlanning: true, judging: true, maxCalls: 4 }, {
      stage: "mapped", entries: [{ path: entry, kind: "module" }], imports: [], external: [], scripts: [],
      omitted: 0, warnings: [], primaryCount: 0, assumptions: [], risks: [], categories: [],
    }, undefined, "observe-v1", { writer: "writer", reviewer: "auditor", guidance: "targeted-v3" });
  const { id: _id, ...rule } = check;
  const target = { ...rule, category: "target" };
  const preserve = { ...target, arguments: "[[2],{}]", referenceArguments: "[[2],{}]" };
  const control = { ...rule, category: "control", arguments: "[[3]]", referenceArguments: "", result: '"3"' };
  const draft = (checks: unknown[]) => refinePlan(mapped, { blocked: "", writable: [entry], notes: ["Keep formatting."], checks });
  assert.throws(() => draft([preserve, control]), /distinguish/);
  const planned = draft([target, preserve, control]);
  assert(planned.project!.checks.every(item => item.kind === "module" && item.preserveArguments));
  assert(!("referenceArguments" in planned.project!.checks[2]!));
  const audit = (caseId: string) => refinePlan(planned, { blocked: "", notes: ["Empty input."],
    questions: [{ question: "Does the field remain empty?", caseId }],
    checks: [{ ...control, category: "boundary", arguments: "[[]]", result: '""' }] });
  assert.throws(() => audit("additional-2"), /sources/);
  assert.deepEqual(audit("additional-1").intent?.questionSources, ["additional-1"]);
});

test("independent review always gets argument evidence while in-place changes remain possible", () => {
  const mapped = projectPlan("trial", digest, { ...scope, checks: [] },
    { includesPlanning: true, judging: true, maxCalls: 4 }, {
      stage: "mapped", entries: [{ path: entry, kind: "module" }], imports: [], external: [], scripts: [],
      omitted: 0, warnings: [], primaryCount: 0, assumptions: [], risks: [], categories: [],
    }, undefined, "observe-v1", { writer: "writer", reviewer: "auditor", guidance: "targeted-v3" });
  const { id: _id, ...rule } = check;
  const target = { ...rule, category: "target" };
  const control = { ...rule, category: "control", arguments: "[[3]]", referenceArguments: "", result: '"3"' };
  const draft = (request: string) => refinePlan({ ...mapped, request },
    { blocked: "", writable: [entry], notes: ["Keep formatting."], checks: [target, control] });
  for (const goal of ["Leave the tree and options untouched.", "Do not mutate the supplied rows or options.",
    "Keep the input arrays intact.", "Sort without modifying the arguments."]) {
    const plan = draft(goal);
    const locked = refinePlan(plan, { blocked: "", notes: ["Empty input."],
      questions: [{ question: "Do the inputs remain intact?", caseId: "additional-1" }],
      checks: [{ ...control, category: "boundary", arguments: "[[]]", result: '""' }] });
    assert.ok(locked.project!.checks.every(c => c.kind === "module" && c.preserveArguments === true));
  }
  for (const goal of ["Sort the array in place.", "Keep the output unchanged.", "Return the supplied list."]) {
    assert.ok(draft(goal).project!.checks.every(c => c.kind === "module" && c.preserveArguments === false));
  }
  assert.throws(() => refinePlan(mapped, { blocked: "", writable: [entry], notes: ["Keep formatting."],
    checks: [{ ...target, preserveArguments: false }, control] }), /argument policy/);
});
