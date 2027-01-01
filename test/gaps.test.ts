import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProject, type ProjectSpec, type ServiceCheck, type WebCheck } from "@hecue/contracts";
import { discoverGaps } from "../tools/project/gaps.ts";

const reload = { action: "reload" } as const;
const topic = { action: "fill", selector: "#subject", value: "Harbor walk" } as const;
const details = { action: "fill", selector: "#details", value: "Two seats" } as const;
const draft: WebCheck = {
  kind: "web", id: "restore", entry: "index.html", expectation: "Restore the subject after refresh.",
  width: 390, height: 844, actions: [topic, details, reload],
  assertion: { selector: topic.selector, property: "value", equals: topic.value },
};
const preference: WebCheck = { ...draft, id: "preference", expectation: "Restore the open sidebar.",
  actions: [{ action: "click", selector: "#sidebar-toggle" }, reload],
  assertion: { selector: "#sidebar-toggle[aria-expanded=true]", property: "text", equals: "Actions" } };
const draftGoal = "Remember each draft field independently as I type, even if just one field is filled. Restore it on reload.";
const panelGoal = "Remember which panel is open across reloads. Make it work with the keyboard.";

function derive(request: string, ...checks: ProjectSpec["checks"]) {
  const files = [...new Set(checks.map(c => c.entry))];
  const spec = parseProject({ projectId: "demo", files, share: [], checks, request, writable: files });
  const before = JSON.stringify(spec);
  const gaps = discoverGaps(spec);
  assert.deepEqual(discoverGaps(spec), gaps);
  assert.equal(JSON.stringify(spec), before);
  assert.ok(gaps.length <= 4);
  for (const { check, reason } of gaps) {
    assert.match(check.id, /^explore-\d+$/);
    assert.ok(reason.length && checks.some(c => reason.includes(c.id)));
    assert.ok(checks.some(c => c.entry === check.entry && c.kind === check.kind));
  }
  parseProject({ ...spec, checks: [...spec.checks, ...gaps.map(g => g.check)] });
  return gaps;
}

test("isolate each demonstrated draft field and challenge stale edits without changing the original expectation", () => {
  const text = { ...draft, id: "second", assertion: { ...draft.assertion, selector: details.selector, equals: details.value } };
  const gaps = derive(draftGoal, draft, text);
  for (const fill of [topic, details]) {
    assert.ok(gaps.some(({ check }) => check.kind === "web" && check.actions.length === 2 &&
      check.actions[0]?.action === "fill" && check.actions[0].selector === fill.selector &&
      check.actions[1]?.action === "reload" && check.assertion.selector === fill.selector &&
      check.assertion.equals === fill.value));
  }
  const changed = gaps.find(g => g.kind === "latest-value")?.check;
  assert.ok(changed?.kind === "web");
  const first = changed.actions[0];
  assert.ok(first?.action === "fill" && first.selector === topic.selector && first.value !== topic.value);
  assert.deepEqual(changed.actions.slice(1), draft.actions);
  assert.deepEqual(changed.assertion, draft.assertion);
  assert.ok(gaps.some(g => g.kind === "second-reload"));
});

test("exercise button keyboard use and re-open an already restored state", () => {
  const gaps = derive(panelGoal, preference);
  const keyed = gaps.find(g => g.kind === "keyboard")?.check;
  assert.ok(keyed?.kind === "web");
  assert.deepEqual(keyed.actions, [{ action: "press", selector: "#sidebar-toggle", key: "Enter" }, reload]);
  const twice = gaps.find(g => g.kind === "second-reload")?.check;
  assert.ok(twice?.kind === "web");
  assert.deepEqual(twice.actions, [...preference.actions,
    { action: "waitForText", selector: preference.assertion.selector, value: "Actions" }, reload]);
  assert.deepEqual(twice.assertion, preference.assertion);
});

test("derive keyboard activation for a named action without changing its setup or result", () => {
  const goal = "Let me use Undo clear with the keyboard.";
  const clear = { action: "clickButton", selector: "footer", name: "Clear" } as const;
  const undo = { action: "clickButton", selector: "main", name: "Undo clear" } as const;
  const wait = { action: "waitForText", selector: "#status", value: "Restored" } as const;
  const before: WebCheck = { ...draft, actions: [topic, clear, reload, undo, wait] };
  const keyed = derive(goal, before).find(g => g.kind === "named-keyboard")?.check;
  assert.ok(keyed?.kind === "web");
  assert.deepEqual(keyed.actions, [topic, clear, reload, { ...undo, action: "pressButton", key: "Enter" }, wait]);
  assert.deepEqual(keyed.assertion, before.assertion);
  assert.deepEqual(derive(goal, before, { ...keyed, id: "wide", width: 1280 }), []);
  assert.deepEqual(derive("Keep Undo clear accessible without a keyboard.", before), []);
  assert.deepEqual(derive("Support keyboard use.", before), []);
  assert.deepEqual(derive(goal, { ...before, actions: [...before.actions, topic] }), []);
});

test("close a restored panel using the keyboard while preserving the earlier activation", () => {
  const click = { action: "click", selector: "#sidebar-toggle" } as const;
  for (const property of ["visible", "expanded"] as const) {
    const assertion = { selector: property === "visible" ? "#sidebar" : click.selector, property, equals: "false" };
    const close = { ...preference, actions: [click, reload, click, reload], assertion };
    const keyed = derive(panelGoal, close).find(g => g.kind === "keyboard")?.check;
    assert.ok(keyed?.kind === "web");
    assert.deepEqual(keyed.actions, [click, reload, { action: "press", selector: click.selector, key: "Enter" }, reload]);
    assert.deepEqual(keyed.assertion, assertion);
    assert.ok(!derive("Remember panels across reloads. Ignore keyboard support.", close)
      .some(g => g.kind === "keyboard"));
  }
  const container: WebCheck = { ...preference, actions: [
    { action: "clickButton", name: "Open", selector: ".button-group" }, reload] };
  assert.ok(!derive(panelGoal, container).some(g => g.kind === "keyboard"));
  const selector = "#more";
  const expandable: WebCheck = { ...preference, actions: [{ action: "click", selector }, reload],
    assertion: { selector, property: "expanded", equals: "true" } };
  assert.ok(derive(panelGoal, expandable).some(g => g.kind === "keyboard"));
  const checkbox: WebCheck = { ...preference,
    assertion: { selector: "#sidebar-toggle", property: "checked", equals: "true" } };
  assert.ok(!derive(panelGoal, checkbox).some(g => g.kind === "keyboard"));
});

test("waits, viewport changes, different expectations and casing of reserved IDs cannot masquerade as new cases", () => {
  const entered: WebCheck = { ...preference, id: "ExPlOrE-1", width: 1200,
    actions: [{ action: "press", selector: "#sidebar-toggle", key: "Enter" },
      { action: "waitForText", selector: "header", value: "Saved" }, reload],
    assertion: { ...preference.assertion, equals: "Another label" } };
  const gaps = derive(panelGoal, preference, entered);
  assert.ok(gaps.length);
  assert.ok(gaps.every(g => g.check.id !== "explore-1"));
  assert.ok(!gaps.some(g => g.kind === "keyboard" && g.check.kind === "web" &&
    g.check.actions.some(a => a.action === "press" && a.key === "Enter")));
  const full = Array.from({ length: 32 }, (_, i) => ({ ...draft, id: "c-" + i }));
  assert.equal(derive(draftGoal, ...full.slice(1)).length, 1);
  assert.deepEqual(derive(draftGoal, ...full), []);
});

test("skip unsupported assumptions, destructive workflows, post-reload reentry and oversize recipes", () => {
  for (const request of ["Make labels easier to read.", "Do not remember anything across reloads.",
    "Remember the field after one reload only.", "Reset the form after reload."]) {
    assert.deepEqual(derive(request, draft), []);
  }
  assert.deepEqual(derive(draftGoal, { ...draft, actions: [topic, reload, topic] }), []);
  assert.deepEqual(derive(draftGoal, { ...draft, actions: [topic, reload, reload] }), []);
  const acknowledgement = { action: "waitForText", selector: "#status", value: "Saved" } as const;
  const acknowledged = derive(draftGoal, { ...draft, actions: [topic, details, acknowledgement, reload] });
  assert.ok(acknowledged.length && !acknowledged.some(g => g.kind === "independent-field"));
  assert.ok(acknowledged.every(g => g.check.kind === "web" &&
    g.check.actions.some(a => a.action === "waitForText" && a.selector === "#status")));
  assert.deepEqual(derive(draftGoal, { ...draft, actions: [reload] }), []);
  assert.deepEqual(derive(draftGoal, { ...draft, assertion: { ...draft.assertion, property: "fits", equals: "true" } }), []);
  const click = { action: "click", selector: "#submit" } as const;
  const long = Array.from({ length: 23 }, () => click);
  assert.deepEqual(derive(draftGoal, { ...draft, actions: [...long, reload] }), []);
  assert.ok(derive(draftGoal, { ...draft, actions: [topic, details, click, reload] })
    .every(g => g.kind === "second-reload"));
});

test("repeat a confirmed durable read across another service restart, preserving the database check", () => {
  const get = { method: "GET", restart: true, path: "/notes", status: 200, body: "", response: "June" } as const;
  const write = { ...get, method: "POST", restart: false, body: "June" } as const;
  const service: ServiceCheck = { id: "api", kind: "service", expectation: "Keep saved notes.", entry: "api.js",
    requests: [write, get], database: { table: "notes", columns: ["title"], rows: [["June"]] } };
  const goal = "Preserve saved notes across restarts.";
  const gaps = derive(goal, service);
  assert.equal(gaps.length, 1);
  const result = gaps[0]!.check;
  assert.ok(result.kind === "service");
  assert.deepEqual(result.requests, [write, get, get]);
  assert.deepEqual(result.database, service.database);
  for (const requests of [[write, { ...get, restart: false }], [{ ...write, status: 403 }, get],
    [write, get, get], [write, { ...get, status: 404 }], [write, { ...get, response: "[]" }],
    [...Array(11).fill(write), get]]) {
    assert.deepEqual(derive(goal, { ...service, requests }), []);
  }
  const json = { ...service, requests: [{ ...write, body: '{"a":1,"b":2}' }, get] };
  const existing = { ...service, id: "already", requests: [{ ...write, body: '{"b":2, "a":1}' }, get, get] };
  assert.deepEqual(derive(goal, json, existing), []);
  assert.deepEqual(derive("Serve the API.", service), []);
});

test("separate autosave from incidental submission and keyboard restoration from a named click", () => {
  const press = { action: "press", selector: topic.selector, key: "Enter" } as const;
  const submit = { ...draft, actions: [topic, press, reload] };
  const direct = derive(draftGoal, submit).find(g => g.kind === "before-submit")?.check;
  assert.ok(direct?.kind === "web");
  assert.deepEqual(direct.actions, [topic, reload]);
  assert.ok(!derive("Restore a draft on reload.", submit).some(g => g.kind === "before-submit"));
  assert.ok(!derive(draftGoal, submit, { ...draft, id: "direct", actions: [topic, reload] })
    .some(g => g.kind === "before-submit"));

  const named = { ...preference, actions: [{ action: "clickButton", selector: "nav", name: "Show" }, reload,
    { action: "waitForText", selector: "#panel", value: "Open" }],
    assertion: { selector: "#toggle", property: "expanded", equals: "true" } } as const;
  assert.ok(!derive(panelGoal, named).some(g => g.kind === "keyboard"));
  const key = { ...press, selector: "#toggle" };
  const proof = derive(panelGoal, named, { ...named, id: "also", actions: [key] })
    .find(g => g.kind === "keyboard")?.check;
  assert.ok(proof?.kind === "web");
  assert.deepEqual(proof.actions, [key, reload]);
  const multiple = derive(panelGoal, named, { ...named, id: "also", actions: [topic, key] });
  const activation = multiple.find(g => g.kind === "activation")?.check;
  assert.ok(activation?.kind === "web");
  assert.deepEqual(activation.actions, [key]);
  assert.deepEqual(activation.assertion, named.assertion);
});
