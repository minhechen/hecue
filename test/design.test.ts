import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Intent } from "@hecue/contracts";
import { planningInput, refinePlan } from "../tools/project/design.ts";
import { projectPlan, projectPayload } from "../tools/project/plan.ts";

function mapped(path: string, kind: Intent["entries"][number]["kind"], request: string, warnings: string[] = []) {
  return projectPlan("review", "a".repeat(64), {
    projectId: "review", request, files: [path], share: [path], writable: [path], checks: [],
  }, { includesPlanning: true, maxCalls: 4 }, {
    stage: "mapped", entries: [{ path, kind }], imports: [], external: [], scripts: [], warnings, sqlite: kind === "service",
    assumptions: [], categories: [], risks: [], primaryCount: 0, omitted: 0,
  });
}

const note = { blocked: "", notes: ["Preserve the previous public behavior."] };
const primary = { ...note, writable: ["index.html"] };
const initial = mapped("index.html", "web", "Remember the applied text after reload.");
const click = { action: "click", selector: "button" };
const reload = { action: "reload" };
function page(category: string, width: number, actions: unknown[], equals = "saved", selector = "output") {
  return { kind: "web", entry: "index.html", category, width, height: 844, actions,
    assertion: { selector, property: "text", equals }, expectation: "Check the visible confirmation." };
}
const target = page("target", 390, [click, reload]);
const control = page("control", 1280, [], "ready");
const draft = refinePlan(initial, { ...primary, checks: [target, control] });

test("review keeps the primary contract and may observe a different output of the same action", () => {
  const checks = [page("boundary", 390, [click, reload], "applied", "#notice")];
  const final = refinePlan(draft, { ...note, checks });
  assert.equal(final.intent?.stage, "locked");
  assert.deepEqual(final.project!.checks.slice(0, 2), draft.project!.checks);
  assert.throws(() => refinePlan(final, { ...note, checks }), /fixed/);
  assert.throws(() => refinePlan(draft, { ...primary, checks }), /Invalid acceptance/);
  assert.throws(() => refinePlan(initial, { ...primary, checks: [target, control], writable: ["extra.js"] }), /scope/);
  assert.throws(() => refinePlan(initial, { ...primary, checks: [target] }), /control/);
  assert.throws(() => refinePlan(initial, { ...primary, blocked: "Missing selector.\nStop." }), /blocked. Missing selector. Stop/);
});

test("relabeling a check or nudging the viewport cannot count as a new scenario", () => {
  const check = (additional: unknown) => refinePlan(draft, { ...note, checks: [additional] });
  assert.throws(() => check({ ...target, category: "boundary" }), /Repeated/);
  assert.throws(() => check(page("boundary", 390, [click, reload], "changed")), /Repeated/);
  assert.throws(() => check(page("recovery", 391, [click, reload])), /omitted/);
  assert.throws(() => check(page("persistence", 390, [reload])), /Persistence/);
  assert.throws(() => check(page("persistence", 390, [click])), /Persistence/);
  assert.throws(() => check(page("control", 390, [click])), /omitted/);
  const superficial = refinePlan(initial, { ...primary, checks: [page("target", 390, []), control] });
  assert.throws(() => refinePlan(superficial, { ...note, checks: [page("boundary", 390, [click])] }), /reload/);
});

const entry = "server.ts";
const service = mapped(entry, "service", "Store items in SQLite.", ["SQLite use detected."]);
const read = { method: "GET", path: "/items", body: "", response: "[]", restart: false, status: 200 };
const post = { ...read, method: "POST", body: '{"name":"A"}', response: "{}", status: 201 };
function api(category: string, requests: unknown[], rows: string[][] = []) {
  return { category, kind: "service", entry, requests, database: { table: "items", columns: ["name"], rows },
    expectation: "Observe the stored names independently." };
}
const extra = { ...note, checks: [api("failure", [{ ...post, body: "{}", status: 400 }])] };
function design(write: typeof post, rows: string[][] = []) {
  return refinePlan(service, { ...note, writable: [entry], checks: [
    api("target", [write, { ...read, restart: true, response: JSON.stringify(rows.flat()) }], rows),
    api("control", [read]),
  ] });
}

test("a rejected request followed by an empty store cannot establish successful SQLite persistence", () => {
  assert.throws(() => refinePlan(design({ ...post, status: 400 }), extra), /SQLite/);
  assert.throws(() => refinePlan(design(post), extra), /SQLite/);
  const approved = refinePlan(design(post, [["A"]]), extra);
  assert.equal(approved.project!.checks[0]!.entry, "compiled/main.mjs");
  assert.equal(approved.criteria[0]!.id, "compile");
  assert.deepEqual(approved.steps[1]!.after, ["compile"]);
});

test("review sees the original entry while the edit projection withholds generated cases and assumptions", t => {
  const dir = mkdtempSync(join(tmpdir(), "hecue-design-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, entry), "console.log('service');");
  const before = design(post, [["A"]]);
  const review = planningInput(before, dir);
  const data = JSON.parse(review.request.split("\n").at(-1)!);
  assert.equal(data.originalChecks[0].entry, entry);
  assert.equal(data.originalChecks[0].requests[0].body, post.body);
  const locked = refinePlan(before, extra);
  const payload = projectPayload(locked, dir);
  assert.doesNotMatch(JSON.stringify(payload), /\/items|previous public behavior|stored names|hecue-design-/);
  assert.deepEqual(JSON.parse(payload.request).outcomes.map((o: {expectation: string}) => o.expectation),
    ["Compile successfully.", "target behavior", "control behavior", "failure behavior"]);
});

test("module cases compare parsed arguments when enforcing novelty", () => {
  const subject = mapped("index.js", "module", "Sum the array.");
  const sum = (category: string, args: string) => ({ kind: "module", category, entry: "index.js",
    exportName: "sum", arguments: args, result: "0", expectation: "Compute the sum." });
  const spec = refinePlan(subject, { ...note, writable: ["index.js"], checks: [sum("target", "[[]]"), sum("control", "[[0]]")] });
  assert.throws(() => refinePlan(spec, { ...note, checks: [sum("boundary", "[ [0] ]")] }), /Repeated/);
});

test("an explicitly named second entry cannot disappear from the approved outcomes", () => {
  const paths = ["cli.js", "add.js"];
  const base = projectPlan("both", "a".repeat(64), {
    projectId: "both", request: "Fix add.js and preserve output in cli.js.",
    files: paths, share: paths, writable: paths, checks: [],
  }, { includesPlanning: true, maxCalls: 3 }, {
    stage: "mapped", entries: [{ path: "cli.js", kind: "node" }, { path: "add.js", kind: "module" }],
    imports: [], external: [], scripts: [], warnings: [], assumptions: [], categories: [], risks: [],
    primaryCount: 0, omitted: 0,
  });
  const check = (category: string, arg: string) => ({ kind: "node", category, entry: "cli.js",
    args: [arg], stdin: "", stdout: arg, stderr: "", exitCode: 0, expectation: "Keep the output." });
  const draft = refinePlan(base, { ...note, writable: paths, checks: [check("target", "a"), check("control", "B")] });
  assert.throws(() => refinePlan(draft, { ...note, checks: [check("boundary", "")] }), /Missing requested entry/);
  const final = refinePlan(draft, { ...note, checks: [check("boundary", ""), { kind: "module", category: "target",
    entry: "add.js", exportName: "add", arguments: "[2,3]", result: "5", expectation: "Add two numbers." }] });
  assert.equal(final.intent!.stage, "locked");
});

test("a static heading or a freshly typed value cannot prove that an input survived reload", () => {
  const start = mapped("index.html", "web", "Remember the applied filter after reload, including its input value.");
  const fill = { action: "fill", selector: "#query", value: "North" };
  const base = refinePlan(start, { ...primary, checks: [
    page("target", 1280, [fill, click], "1 match"), page("control", 390, [], "3 matches"),
  ] });
  const heading = page("persistence", 390, [fill, click, reload], "All titles", "h1");
  const actual = { ...heading, assertion: { selector: "#query", property: "value", equals: "North" } };
  for (const check of [heading, { ...actual, actions: [fill, click, reload, fill] },
    { ...actual, assertion: { ...actual.assertion, selector: "#other" } },
    { ...actual, assertion: { ...actual.assertion, equals: "" } }]) {
    assert.throws(() => refinePlan(base, { ...note, checks: [check] }), /[Pp]ersistence|restored input/);
  }
  assert.equal(refinePlan(base, { ...note, checks: [actual] }).intent!.stage, "locked");
});

test("a database containing rows cannot make a blank collection read a persistence witness", () => {
  function lock(response: string, status = 200) {
    const design = refinePlan(service, { ...note, writable: [entry], checks: [
      api("target", [post, { ...read, restart: true, response, status }], [["A"]]),
      api("control", [read]),
    ] });
    return refinePlan(design, extra);
  }
  for (const empty of ["[]", "[ ]", "null", "", "{}"]) {
    assert.throws(() => lock(empty), /SQLite/);
  }
  assert.throws(() => lock("", 204), /SQLite/);
  assert.equal(lock('[{"name":"A"}]').intent!.stage, "locked");
});

test("a request to clear the input value on reload can assert an empty field", () => {
  const start = mapped("index.html", "web", "Clear the input value on reload.");
  const fill = { action: "fill", selector: "#query", value: "North" };
  const base = refinePlan(start, { ...primary, checks: [
    { ...page("target", 1280, [fill, reload]), assertion: { selector: "#query", property: "value", equals: "" } },
    page("control", 390, [], "ready"),
  ] });
  const edge = { ...page("recovery", 390, [fill, click, reload]),
    assertion: { selector: "#query", property: "value", equals: "" } };
  assert.equal(refinePlan(base, { ...note, checks: [edge] }).intent!.stage, "locked");
});

test("waiting for a visible acknowledgement cannot create new coverage or prove persistence", () => {
  const wait = { action: "waitForText", selector: "output", value: "saved" };
  assert.throws(() => refinePlan(initial, { ...primary, checks: [target, control,
    page("persistence", 390, [wait, reload])] }), /Persistence requires/);
  assert.throws(() => refinePlan(draft, { ...note, checks: [
    page("boundary", 390, [click, wait, reload])] }), /Repeated acceptance/);
  assert.throws(() => refinePlan(draft, { ...note, checks: [
    page("boundary", 1280, [click, wait, reload])] }), /omitted scenario/);
  const locked = refinePlan(draft, { ...note, checks: [page("persistence", 1280,
    [{ action: "press", selector: "button", key: "Enter" }, wait, reload])] });
  assert.equal(locked.intent?.stage, "locked");
});

test("web interactions are bounded and boolean measurements use explicit values", () => {
  const check = page("boundary", 390, [{ action: "press", selector: "#editor", key: "Enter" }]);
  const review = (replacement: unknown) => refinePlan(draft, { ...note, checks: [replacement] });
  for (const action of [
    { action: "press", selector: "#editor", key: "Meta+Q" },
    { action: "waitForText", selector: "output", value: "   " },
    { action: "clickButton", selector: "form", name: "" },
    { action: "doubleClick", selector: "#editor", force: true },
  ]) assert.throws(() => review({ ...check, actions: [action] }));
  for (const property of ["focused", "checked", "fits", "touchTargets"]) {
    const assertion = { selector: "input", property, equals: "true" };
    assert.equal(review({ ...check, assertion }).intent?.stage, "locked");
    assert.throws(() => review({ ...check, assertion: { ...assertion, equals: "yes" } }), /boolean/);
  }
});

test("navigation alone and geometry cannot establish stored application data", () => {
  for (const property of ["fits", "touchTargets", "focused"]) {
    const check = { ...page("persistence", 390, [click, reload]),
      assertion: { property, selector: "form", equals: "true" } };
    assert.throws(() => refinePlan(initial, { ...primary, checks: [target, control, check] }), /Persistence requires/);
  }
  const tab = { action: "press", selector: "button", key: "Tab" };
  assert.throws(() => refinePlan(initial, { ...primary,
    checks: [target, control, page("persistence", 390, [tab, reload])] }), /Persistence requires/);
});

test("a requested view survives reload before another view is selected", () => {
  const select = { action: "click", selector: "nav a[href='#/pending']" };
  const message = { action: "waitForText", selector: "article:only-child", value: "Invoice" };
  const back = { action: "click", selector: "nav a[href='#/']" };
  const verify = (request: string, view = select, rest: unknown[] = [back]) => {
    const base = mapped("index.html", "web", request);
    const first = refinePlan(base, { ...primary,
      checks: [page("target", 390, [click, reload, view, message, ...rest]), control] });
    const reviewed = refinePlan(first, { ...note, checks: [page("recovery", 1280, [back])] });
    assert.deepEqual(reviewed.project!.checks.slice(0, 2), first.project!.checks);
    return reviewed;
  };
  const request = "Keep the selected view across reloads.";
  const locked = verify(request);
  assert.equal(locked.intent!.stage, "locked");
  assert.deepEqual(locked.intent!.categories, ["target", "control", "recovery", "persistence"]);
  const check = locked.project!.checks.at(-1)!;
  assert.equal(check.kind, "web");
  assert.equal(check.id, "derived-1");
  assert.deepEqual(check.actions, [click, reload, select, message, reload]);
  assert.deepEqual(check.assertion, { selector: message.selector, property: "text", equals: message.value });
  for (const plan of [verify("Keep saved data across reloads. Add a filter."),
    verify("Do not keep the selected view after a reload."), verify(request, click), verify(request, select, [reload])]) {
    assert.equal(plan.project!.checks.length, 3);
  }
});

test("recovery plans measure the requested action without assuming a visible empty container", t => {
  const dir = mkdtempSync(join(tmpdir(), "hecue-design-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "index.html"), "<main hidden><ul></ul></main><button>Recover</button>");
  const schema = (request: string) => JSON.stringify(planningInput(mapped("index.html", "web", request), dir).schema);
  const recovery = schema("Let me recover a deleted item even when the list is empty.");
  assert.match(recovery, /buttonReady/);
  assert.doesNotMatch(recovery, /emptyList/);
  assert.match(schema("Keep the empty list visible after deletion."), /emptyList/);
  const named = { ...target, assertion: { property: "buttonReady", selector: "body", equals: "Recover" } };
  assert.doesNotThrow(() => refinePlan(initial, { ...primary, checks: [named, control] }));
  assert.throws(() => refinePlan(initial, { ...primary,
    checks: [{ ...named, assertion: { ...named.assertion, equals: " " } }, control] }), /button name/);
});
