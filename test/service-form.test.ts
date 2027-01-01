import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseProject } from "@hecue/contracts";
import { discover } from "../tools/project/discover.ts";
import { effectCoverage } from "../tools/project/effects.ts";
import { planningInput, refinePlan } from "../tools/project/design.ts";
import { projectPlan, projectPayload } from "../tools/project/plan.ts";

const page = "index.html";
const service = "prefs.cjs";
const request = "Save my account settings in the browser across sessions in index.html and allow sign in again.";
const get = { method: "GET", path: "/prefs/alice", body: "", status: 200, restart: false, response: '{"mode":"light"}' };
const save = { ...get, method: "PUT", restart: true, body: '{"mode":"dark"}', response: "{}" };
const changed = { ...get, response: save.body };
const ui = { entry: page, signIn: "#sample", field: "#mode", submit: "#submit", notice: "#message",
  width: 390, height: 844, initial: "light", value: "dark", success: "Saved", refusal: "Rejected", injectRefusal: false };
const database = { table: "prefs", columns: ["id", "mode"], rows: [["alice", "dark"], ["bob", "light"]] };
const target = { kind: "service", entry: service, expectation: "Only Alice's preference changes.", ui, database,
  requests: [get, save, changed, { ...changed, restart: true }] };
const refusal = { ...target, ui: { ...ui, injectRefusal: true }, expectation: "A refused change never persists.",
  database: { ...database, rows: [["alice", "light"], ["bob", "light"]] },
  requests: [get, { ...save, status: 409 }, get, { ...get, restart: true }] };
const files = [page, service];
const spec = { projectId: "form", request, files, writable: files, share: [] };

test("a service form binds the page, read and write phases, target and untouched controls", () => {
  const parse = (update: object) => parseProject({ ...spec, checks: [{ id: "toggle", ...target, ...update }] });
  assert.deepEqual(parse({}).checks[0], { id: "toggle", ...target });
  assert.deepEqual(parse(refusal).checks[0], { id: "toggle", ...refusal });
  for (const patch of [{ entry: "unselected.html" }, { entry: service }, { submit: "" }, { value: ui.initial },
    { refusal: ui.success }, { injectRefusal: true }, { signIn: "" }]) {
    assert.throws(() => parse({ ui: { ...ui, ...patch } }));
  }
  for (const rows of [[["alice", "dark"]], [["alice", "dark"], ["alice", "light"]], refusal.database.rows]) {
    assert.throws(() => parse({ database: { ...database, rows } }));
  }
  for (const patch of [{ status: 503 }, { restart: false }, { method: "DELETE" }]) {
    assert.throws(() => parse({ requests: [get, { ...save, ...patch }, ...target.requests.slice(2)] }));
  }
  assert.throws(() => parse({ requests: target.requests.slice(0, 3) }));
  assert.throws(() => parse({ requests: [...target.requests.slice(0, 3), { ...get, restart: true, path: "/prefs/bob" }] }));
  assert.throws(() => parse({ database: null }));
});

test("a rejection must exercise the same account, service, sign-in and preference", () => {
  function rejectedCases(update: object) {
    const input = parseProject({ ...spec, requires: ["account-save", "refused-save"],
      checks: [{ id: "save", ...target }, { id: "refused", ...refusal, ...update }] });
    return effectCoverage(projectPlan("pair", "a".repeat(64), input)).find(c => c.effect === "refused-save")!.cases;
  }
  assert.deepEqual(rejectedCases({}), ["refused"]);
  const { signIn: _signIn, ...auto } = refusal.ui;
  for (const ui of [auto, { ...auto, signIn: "#other" }, { ...refusal.ui, field: "#other" }]) {
    assert.deepEqual(rejectedCases({ ui }), []);
  }
  assert.deepEqual(rejectedCases({ database: { ...database, rows: [["bob", "light"], ["alice", "light"]] } }), []);
  assert.deepEqual(rejectedCases({ requests: refusal.requests.map(r => ({ ...r, path: "/prefs/bob" })) }), []);
});

test("a cross-session account request can select one related service and freeze both UI scenarios", t => {
  const dir = mkdtempSync(join(tmpdir(), "hecue-service-map-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, page), '<script src="app.js"></script>');
  writeFileSync(join(dir, "app.js"), 'const path="/prefs/alice"; fetch(path)');
  const server = 'require("node:sqlite"); require("node:http").createServer(() => "/prefs/alice").listen(process.env.HECUE_SOCKET)';
  writeFileSync(join(dir, service), server);
  const { files, writable, workspace, ...map } = discover(dir, request);
  assert.deepEqual(workspace.blockers, []);
  assert.deepEqual(files, [page, "app.js", service]);
  assert.equal(map.sqlite, true);
  assert.match(map.warnings.join(" "), /account service/);
  const plan = projectPlan("form", "a".repeat(64), { ...spec, files, writable, share: files, checks: [] },
    { includesPlanning: true, maxCalls: 4 }, { ...map, stage: "mapped", primaryCount: 0, assumptions: [], categories: [], risks: [] });
  const input = planningInput(plan, dir);
  assert.match(JSON.stringify(input.schema), /injectRefusal/);
  const control = { ...target, category: "control", ui: null, database: null, requests: [get] };
  const notes = { blocked: "", notes: ["Use disposable accounts."] };
  const draft = refinePlan(plan, { ...notes, writable: [service], checks: [{ ...target, category: "target" }, control] });
  const approved = refinePlan(draft, { ...notes, checks: [{ ...refusal, category: "failure" }] });
  assert.equal(approved.intent?.stage, "locked");
  assert.match(approved.environmentId, /chromium-.*sqlite-/);
  assert.doesNotMatch(projectPayload(approved, dir).request, /injectRefusal|#submit|Rejected/);

  for (const goal of ["Save my account settings in the browser.", "Do not save my account settings in the browser across sessions."]) {
    assert.equal(discover(dir, goal).files.includes(service), false);
  }
  for (const script of ['// fetch("/prefs/alice")', "console.log('fetch(\"/prefs/alice\")')", 'const path="/prefs/alice"; fetch("/other")']) {
    writeFileSync(join(dir, "app.js"), script);
    assert.equal(discover(dir, request).files.includes(service), false);
  }
  writeFileSync(join(dir, "app.js"), 'fetch("/prefs/alice")');
  assert.equal(discover(dir, request).files.includes(service), true);
  writeFileSync(join(dir, service), server.replace("alice", "james"));
  assert.equal(discover(dir, request).files.includes(service), false);
  writeFileSync(join(dir, "other.cjs"), server);
  assert.equal(discover(dir, request).entries.length, 1);
  assert.match(discover(dir, request).warnings.join(" "), /No matching account service/);
});
