import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parsePlan } from "@hecue/contracts";
import { planningInput, refinePlan } from "../tools/project/design.ts";
import { projectPayload, projectPlan } from "../tools/project/plan.ts";

const entry = "title.mjs";
const scope = { projectId: "private-project", category: "private-category", version: "private-version", rootDigest: "a".repeat(64) };
const selection = { id: "3ec139c7-1686-4922-8b14-beee1c1b109f", generation: 7 };
const selected = projectPlan("title", "b".repeat(64), {
  projectId: scope.projectId, request: "Trim outer whitespace and preserve the title's spelling.",
  files: [entry], share: [entry], writable: [entry], checks: [],
}, { includesPlanning: true, maxCalls: 3 }, {
  stage: "mapped", entries: [{ kind: "node", path: entry }], imports: [], external: [], scripts: [],
  warnings: [], omitted: 0, assumptions: [], risks: [], categories: [], primaryCount: 0,
}, { scope, selection });
const unselected = parsePlan({ ...selected, memory: { scope } });
function check(category: string, input: string, output: string) {
  return { kind: "node", entry, category, expectation: "Keep exactly the trimmed title.",
    args: [input], stdout: output + "\n", stdin: "", stderr: "", exitCode: 0 };
}
const target = check("target", "  Garden  ", "Garden");
const control = check("control", "iOS", "iOS");
const boundary = check("boundary", "\t\t", "");
const design = { blocked: "", notes: ["Titles use one argument."], writable: [entry], checks: [target, control] };
const applied = { ...design, lessonDecision: "applied", checks: [...design.checks, boundary] };
const review = { blocked: "", notes: ["Internal spaces should be preserved."],
  checks: [check("boundary", "  Blue   Sky ", "Blue   Sky")] };

test("applying a lesson requires a distinct check in the selected risk category", () => {
  assert.throws(() => refinePlan(selected, design, "boundary"), /explicit decline/);
  assert.throws(() => refinePlan(selected, { ...design, lessonDecision: "applied" }, "boundary"), /fresh check/);
  assert.throws(() => refinePlan(selected, applied, "recovery"), /fresh check/);
  assert.throws(() => refinePlan(selected, { ...applied,
    checks: [...design.checks, { ...target, category: "boundary" }] }, "boundary"), /Repeated/);
  const draft = refinePlan(selected, applied, "boundary");
  assert.equal(draft.intent!.lessonDecision, "applied");
  assert.deepEqual(draft.intent!.categories, ["target", "control", "boundary"]);
  assert.equal(draft.project!.checks[2]!.id, "primary-3");
  assert.throws(() => refinePlan(draft, { ...review, lessonDecision: "declined" }), /Invalid acceptance/);
  const locked = refinePlan(draft, review);
  assert.equal(locked.intent!.lessonDecision, "applied");
  assert.deepEqual(locked.memory, selected.memory);
  assert.deepEqual(locked.project!.checks.slice(0, 3), draft.project!.checks);
});

test("declining a suggestion leaves the requested checks unchanged and still requires review", () => {
  const draft = refinePlan(selected, { ...design, lessonDecision: "declined" }, "boundary");
  assert.equal(draft.intent!.stage, "drafted");
  assert.deepEqual(draft.project, refinePlan(unselected, design).project);
  assert.equal(refinePlan(draft, review).intent!.lessonDecision, "declined");
  assert.throws(() => refinePlan(unselected, applied), /Invalid acceptance/);
  assert.throws(() => refinePlan(unselected, applied, "boundary"), /authorization/);
  assert.throws(() => refinePlan(selected, applied), /authorization/);
});

test("only initial design receives a risk hint and the model never receives the lesson identity", t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-memory-design-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, entry), "console.log(process.argv[2]);\n");
  assert.throws(() => planningInput(selected, root), /authorization/);
  assert.throws(() => planningInput(unselected, root, "boundary"), /authorization/);
  const input = planningInput(selected, root, "boundary");
  assert.match(input.request, /reviewing the boundary category/);
  assert.ok(input.schema.required.includes("lessonDecision"));
  for (const value of [...Object.values(scope), selection.id]) assert.ok(!JSON.stringify(input).includes(value));
  const draft = refinePlan(selected, applied, "boundary");
  const baseline = refinePlan(unselected, { ...design, checks: applied.checks });
  assert.throws(() => planningInput(draft, root, "boundary"), /authorization/);
  assert.deepEqual(planningInput(draft, root), planningInput(baseline, root));
  assert.deepEqual(projectPayload(refinePlan(draft, review), root), projectPayload(refinePlan(baseline, review), root));
});
