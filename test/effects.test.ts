import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProjectSpec, WebCheck } from "@hecue/contracts";
import { directEvidence, effectCoverage, requiredEffects } from "../tools/project/effects.ts";
import { projectPlan } from "../tools/project/plan.ts";
import { gaps } from "../tools/project/gaps.ts";

const c: WebCheck = { id: "status", entry: "page.html", kind: "web", expectation: "Read the status.",
  width: 390, height: 640, actions: [{ action: "click", selector: "#save" }],
  assertion: { selector: "output", property: "text", equals: "Ready" } };
const project: ProjectSpec = { projectId: "ledger", request: "Download all rows of sales.csv.",
  checks: [c], writable: [c.entry], files: [c.entry], share: [] };
function assess(changes: Partial<ProjectSpec>) {
  return projectPlan("effects", "a".repeat(64), { ...project, ...changes }, undefined, undefined, undefined, "strict-v1");
}

test("direct evidence binds file, retry, persistence and explicit obligations to the plan", () => {
  const plan = assess({});
  assert.deepEqual(plan.project?.requires, ["download"]);
  assert.equal(gaps(plan)[0]?.kind, "download");
  assert.equal(directEvidence(plan, [{ criterionId: "status", outcome: "met" }])[0]?.outcome, "unavailable");
  const name = "sales.csv";
  const download = { name, content: "Order,Amount\n2,5\n" };
  const correct = assess({ checks: [{ ...c, download }] });
  assert.deepEqual(effectCoverage(correct)[0]!.cases, [c.id]);
  assert.equal(directEvidence(correct, [{ criterionId: c.id, outcome: "met" }])[0]?.outcome, "met");
  const wrong = assess({ checks: [{ ...c, download: { ...download, name: "other.csv" } }] });
  assert.deepEqual(effectCoverage(wrong)[0]!.cases, []);
  const retry = assess({ request: "Download sales.csv and support retry.", checks: [{ ...c, download }] });
  assert.deepEqual(effectCoverage(retry).map(x => x.cases), [[c.id], []]);
  assert.deepEqual(requiredEffects({ ...project, request: "Only change the label on the Download button." }), []);
  assert.deepEqual(requiredEffects({ ...project, request: "Keep preferences after I sign out and sign back in." }), ["account-save"]);
  assert.deepEqual(requiredEffects({ ...project, request: "Use defaults.", requires: ["account-save"] }), ["account-save"]);
  assert.deepEqual(requiredEffects({ ...project, request: "\u4e0b\u8f7d\u62a5\u8868\uff0c\u5931\u8d25\u540e\u91cd\u8bd5" }),
    ["download", "retry-download"]);
});

test("retry and normal downloads must exercise the same frozen file", () => {
  const common = { request: "Download sales.csv and support retry.", files: [c.entry, "ledger.csv", "other.csv"] };
  const download = { name: "sales.csv", source: "ledger.csv", failFirst: false };
  const direct = { ...c, download };
  const retry: WebCheck = { ...c, id: "retry", download: { ...download, failFirst: true },
    actions: [...c.actions, { action: "waitForText", selector: "output", value: "Failed" }, ...c.actions] };
  function cases(...checks: WebCheck[]) {
    return effectCoverage(assess({ ...common, checks })).map(x => x.cases);
  }
  assert.deepEqual(cases(retry), [[], []]);
  assert.deepEqual(cases(direct, retry), [[c.id], [retry.id]]);
  assert.deepEqual(cases({ ...direct, download: { ...download, source: "other.csv" } }, retry), [[c.id], []]);
});

test("closing the tab adds a separate check without replacing the reload check", () => {
  const request = "Remember this setting when this tab is closed and the site opens again.";
  const reload: WebCheck = { ...c, actions: [...c.actions, { action: "reload" }] };
  const plan = assess({ request, checks: [reload] });
  assert.deepEqual(plan.project?.checks[0], reload);
  assert.deepEqual(effectCoverage(plan)[0]?.cases, ["verify-reopen"]);
  const noChange = assess({ request, checks: [{ ...c, actions: [{ action: "reopen" }] }] });
  assert.deepEqual(effectCoverage(noChange)[0]?.cases, []);
  const rewritten = assess({ request, checks: [{ ...c, actions: [...c.actions, { action: "reopen" }, ...c.actions] }] });
  assert.deepEqual(effectCoverage(rewritten)[0]?.cases, []);
  const ambiguous = assess({ request, checks: [reload, { ...reload, id: "other" }] });
  assert.deepEqual(effectCoverage(ambiguous)[0]?.cases, []);
});
