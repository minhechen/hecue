import assert from "node:assert/strict";
import { test } from "node:test";
import type { Intent, ModuleCheck, NodeCheck, ProjectSpec, ServiceCheck, WebCheck } from "@hecue/contracts";
import { gaps } from "../tools/project/gaps.ts";
import { projectPlan } from "../tools/project/plan.ts";

function plan(checks: ProjectSpec["checks"], intent?: Pick<Intent, "stage" | "categories">) {
  const files = [...new Set(checks.map(c => c.entry))];
  const spec = { projectId: "sample", files, share: files, writable: files, checks, request: "Private request" };
  return projectPlan("sample", "a".repeat(64), spec, intent && { maxCalls: 4, includesPlanning: true }, intent && {
    ...intent, entries: checks.map(c => ({ path: c.entry, kind: c.kind })), primaryCount: 2,
    imports: [], scripts: [], external: [], warnings: [], assumptions: [], risks: ["Private risk"], omitted: 0,
  });
}

const fill = { action: "fill", selector: "#private", value: "private value" } as const;
const web: WebCheck = { kind: "web", entry: "index.html", id: "edit", expectation: "Private expectation",
  width: 480, height: 800, actions: [fill], assertion: { property: "value", selector: fill.selector, equals: fill.value } };
const reload = { action: "reload" } as const;

test("gap review returns case IDs and advice without exposing inputs or changing the plan", () => {
  const frozen = plan([web]);
  const before = JSON.stringify(frozen);
  const suggestions = gaps(frozen);
  assert.deepEqual(suggestions.map(g => g.kind).sort(), ["control", "web-negative", "web-reload"]);
  assert.ok(suggestions.every(g => g.suggestion.length && g.cases.join() === "edit"));
  assert.doesNotMatch(JSON.stringify(suggestions), /private/i);
  assert.deepEqual(gaps(frozen), suggestions);
  assert.equal(JSON.stringify(frozen), before);
});

test("a different field, layout assertion or retyping after reload cannot demonstrate restoration", () => {
  const clear = { ...web, id: "clear", actions: [{ ...fill, value: "" }], assertion: { ...web.assertion, equals: "" } };
  const suggestions = gaps(plan([web, clear, { ...web, id: "again", actions: [fill, reload, fill] },
    { ...web, id: "other", actions: [{ ...fill, selector: "#other" }, reload] },
    { ...web, id: "layout", actions: [fill, reload], assertion: { ...web.assertion, property: "fits", equals: "true" } }]));
  assert.deepEqual(suggestions.find(g => g.kind === "web-reload")?.cases, ["edit", "again", "layout"]);
  assert.deepEqual(suggestions.find(g => g.kind === "web-negative")?.cases, ["other"]);
  assert.deepEqual(gaps(plan([web, clear, { ...web, id: "restore", actions: [fill, reload] }])), []);
});

test("reloading after the same edit must check the intended result", () => {
  const restore: WebCheck = { ...web, id: "restore", actions: [fill, reload] };
  const unrelated = { ...restore, id: "unrelated", assertion: { ...web.assertion, selector: "#email", equals: "" } };
  const visible: WebCheck = { ...restore, id: "visible", assertion: { ...web.assertion, property: "visible", equals: "true" } };
  const missing = (checks: WebCheck[]) => gaps(plan(checks)).find(g => g.kind === "web-reload")?.cases ?? [];
  assert.deepEqual(missing([unrelated]), ["unrelated"]);
  assert.ok(missing([web, unrelated, visible]).includes("edit"));
  assert.ok(!missing([web, unrelated, visible, restore]).includes("edit"));
});

test("repeating a toggle at another viewport does not supply a control or verify persistence", () => {
  const toggle: WebCheck = { ...web, id: "toggle", actions: [{ action: "click", selector: "#check" }],
    assertion: { selector: "#check", property: "checked", equals: "true" } };
  const mobile = { ...toggle, id: "mobile", width: 320 };
  assert.deepEqual(gaps(plan([toggle, mobile])).map(g => [g.kind, g.cases]), [
    ["control", ["toggle", "mobile"]], ["web-reload", ["toggle", "mobile"]],
  ]);
  assert.deepEqual(gaps(plan([toggle, { ...mobile, actions: [...toggle.actions, reload] }])), []);
});

const cli: NodeCheck = { kind: "node", entry: "tool.js", id: "run", expectation: "Print a name",
  args: ["Ada"], stdin: "", stdout: "Ada", stderr: "", exitCode: 0 };
const mod: ModuleCheck = { kind: "module", entry: "tool.js", id: "module", expectation: "Return length",
  exportName: "length", arguments: '["Ada"]', result: "3" };

test("edge cases are scoped to the command or export, even in the same file", () => {
  const empty = { ...mod, arguments: '[""]', result: "0", id: "empty" };
  const error = { ...cli, id: "missing", args: [], exitCode: 1, stderr: "Name required", stdout: "" };
  const suggestions = gaps(plan([cli, mod, { ...empty, exportName: "other" }]));
  assert.deepEqual(suggestions.find(g => g.kind === "node-edge")?.cases, ["run"]);
  assert.deepEqual(suggestions.find(g => g.kind === "module-edge")?.cases, ["module"]);
  assert.deepEqual(gaps(plan([cli, error, mod, empty])), []);
});

test("only locked intent contributes coverage and a control for a different entry is insufficient", () => {
  const other = { ...cli, entry: "other.js", id: "other" };
  const edge = { ...cli, id: "edge", args: ["A"] };
  assert.deepEqual(gaps(plan([cli, other], { stage: "drafted", categories: ["target", "control"] })), []);
  const locked = plan([cli, other, edge], { stage: "locked", categories: ["target", "control", "boundary"] });
  assert.deepEqual(gaps(locked).map(g => [g.kind, g.cases]), [["control", ["run"]]]);
});

test("a read before a write and a refusal on another route do not establish readback or rejection", () => {
  const write = { method: "POST", path: "/notes", body: "note", status: 201, response: "ok", restart: false } as const;
  const read = { ...write, method: "GET", body: "", status: 200, response: "note" } as const;
  const refused = { ...write, body: "", status: 400, response: "Missing text" };
  const save: ServiceCheck = { kind: "service", id: "save", entry: "service.js", expectation: "Save a note",
    requests: [read, write] };
  const reject = { ...save, id: "reject", requests: [refused] };
  assert.deepEqual(gaps(plan([save, { ...reject, requests: [{ ...refused, path: "/other" }] }])).map(g => g.kind),
    ["service-readback", "service-rejection"]);
  assert.deepEqual(gaps(plan([{ ...save, requests: [write, read] }, reject])), []);
  assert.deepEqual(gaps(plan([{ ...save, database: { table: "notes", columns: ["body"], rows: [["note"]] } }, reject])), []);
});

test("readback follows the same resource or its collection", () => {
  const write = { method: "POST", path: "/api/notes", body: "note", status: 201, response: "ok", restart: false } as const;
  const missing = (path: string, request: ServiceCheck["requests"][number] = write) =>
    gaps(plan([{ kind: "service", entry: "service.js", id: "save", expectation: "Save a note",
      requests: [request, { ...write, method: "GET", path, body: "", status: 200, response: "note" }] }]))
      .some(g => g.kind === "service-readback");
  assert.ok(missing("/health"));
  assert.ok(missing("/api/notes-summary"));
  assert.ok(!missing("/api/notes/42"));
  assert.ok(!missing("/api/notes?sort=title"));
  const update = { ...write, method: "PUT", path: "/api/notes/42" } as const;
  assert.ok(missing("/api/notes/9", update));
  assert.ok(!missing("/api/notes", update));
});

test("a different selected value cannot stand in for persistence of this option", () => {
  const select = { action: "select", selector: "#region", value: "north" } as const;
  const first = { ...web, actions: [select], assertion: { ...web.assertion, selector: "#region", equals: "north" } };
  const second = { ...first, id: "other", actions: [{ ...select, value: "south" }, reload],
    assertion: { ...first.assertion, equals: "south" } };
  assert.deepEqual(gaps(plan([first, second])).find(g => g.kind === "web-reload")?.cases, ["edit"]);
  assert.ok(!gaps(plan([{ ...first, actions: [select, reload] }])).some(g => g.kind === "web-reload"));
});

test("a compound keyboard check can pass with focus already on the destination", () => {
  const tab = { action: "press", selector: "#first", key: "Tab" } as const;
  const check: WebCheck = { ...web, id: "navigation", assertion: { property: "focused", selector: "#last", equals: "true" },
    actions: [{ action: "press", selector: "#last", key: "Enter" },
      { action: "waitForText", selector: "#count", value: "1" }, tab] };
  const focus = { ...check, id: "standalone", actions: [tab] };
  const suggestions = (checks: WebCheck[]) => gaps(plan(checks)).filter(g => g.kind === "keyboard-focus");
  assert.deepEqual(suggestions([check])[0]?.cases, ["navigation"]);
  assert.ok(!JSON.stringify(suggestions([check])).includes("#last"));
  assert.equal(suggestions([check, focus]).length, 0);
  assert.equal(suggestions([check, { ...focus, width: 1280 }]).length, 1);
});
