import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProject, type ServiceCheck, type WebCheck } from "@hecue/contracts";
import { counterexamples, type Check } from "../tools/project/counterexamples.ts";

const base = { id: "saved", entry: "main.js", expectation: "Read back the saved name." };
const web: WebCheck = { ...base, kind: "web", entry: "index.html", width: 375, height: 700,
  actions: [], assertion: { selector: "#name", property: "text", equals: "June" } };

function probe(check: Check) {
  const spec = { projectId: "demo", request: "Save a name.", files: [check.entry], writable: [check.entry], share: [] };
  const locked = parseProject({ ...spec, checks: [check] }).checks[0]!;
  const trials = counterexamples(locked);
  assert.deepEqual(trials, counterexamples(locked));
  assert.deepEqual(locked, check);
  assert.ok(trials.length <= 2);
  assert.equal(new Set(trials.map(t => t.kind)).size, trials.length);
  for (const { trial } of trials) {
    assert.notDeepEqual(trial, check);
    assert.deepEqual(parseProject({ ...spec, checks: [trial] }).checks, [trial]);
  }
  return trials;
}

test("omitting save or its value preserves setup, reload and the final assertion without waiting for success", () => {
  const ready = { action: "waitForText", selector: "#editor", value: "Ready" } as const;
  const fill = { action: "fill", selector: "#input", value: "June" } as const;
  const save = { action: "clickButton", selector: "form", name: "Save" } as const;
  const ack = { action: "waitForText", selector: "#status", value: "Saved" } as const;
  const reload = { action: "reload" } as const;
  assert.deepEqual(probe({ ...web, actions: [ready, fill, save, ack, reload, ack] }), [
    { kind: "omit-action", trial: { ...web, actions: [ready, fill, reload] } },
    { kind: "omit-fill", trial: { ...web, actions: [ready, save, reload] } },
  ]);
});

test("initial state is distinct from omitting only the last action, and waits and reloads alone produce no probes", () => {
  const open = { action: "doubleClick", selector: "#name" } as const;
  const escape = { action: "press", key: "Escape", selector: "#input" } as const;
  assert.deepEqual(probe({ ...web, actions: [open, escape] }), [
    { kind: "omit-action", trial: { ...web, actions: [open] } },
    { kind: "initial-state", trial: web },
  ]);
  assert.deepEqual(probe({ ...web, actions: [open] }), [{ kind: "omit-action", trial: web }]);
  assert.deepEqual(probe({ ...web, actions: [{ action: "reload" },
    { action: "waitForText", selector: "#name", value: "June" }] }), []);
  assert.deepEqual(probe(web), []);
});

test("node and module probes remove supplied inputs without altering output or unrelated values", () => {
  const cli = { ...base, kind: "node", args: ["name"], stdin: "June\n", exitCode: 0, stdout: "June", stderr: "" } as const;
  assert.deepEqual(probe(cli), [
    { kind: "omit-args", trial: { ...cli, args: [] } },
    { kind: "omit-stdin", trial: { ...cli, stdin: "" } },
  ]);
  assert.deepEqual(probe({ ...cli, args: [], stdin: "" }), []);
  const fn = { ...base, kind: "module", arguments: '[{"name":"June"},true]', exportName: "get", result: '"June"' } as const;
  const empty = { ...fn, arguments: "[]" };
  assert.deepEqual(probe(fn), [
    { kind: "omit-args", trial: empty },
    { kind: "omit-last-argument", trial: { ...fn, arguments: '[{"name":"June"}]' } },
  ]);
  assert.deepEqual(probe({ ...fn, arguments: "[[-0],false]" }), [{ kind: "omit-args", trial: empty }]);
  assert.deepEqual(probe({ ...fn, arguments: "[ ]" }), []);
});

test("service probes keep measured reads and row assertions, with no restart before the first request", () => {
  const read = { method: "GET", path: "/name", body: "", status: 200, response: "June", restart: false } as const;
  const save = { ...read, method: "PUT", body: "June", response: "", status: 204 } as const;
  const rejected = { ...save, status: 409 };
  const service: ServiceCheck = { ...base, kind: "service", requests: [read],
    database: { table: "names", columns: ["name"], rows: [["June"]] } };
  assert.deepEqual(probe({ ...service, requests: [save, rejected, { ...read, restart: true }] }), [
    { kind: "omit-write", trial: service },
  ]);
  const earlier = { ...save, body: "March" };
  assert.deepEqual(probe({ ...service, requests: [earlier, { ...save, restart: true }, read, read] }), [
    { kind: "omit-write", trial: { ...service, requests: [earlier, { ...read, restart: true }, read] } },
  ]);
  assert.deepEqual(probe({ ...service, requests: [rejected, read] }), []);
  assert.deepEqual(probe({ ...service, requests: [save] }), []);
  assert.deepEqual(probe(service), []);
});

test("a saved menu selection is challenged independently from submitting the form", () => {
  const select = { action: "select", selector: "#region", value: "north" } as const;
  const save = { action: "clickButton", selector: "form", name: "Save" } as const;
  const reload = { action: "reload" } as const;
  assert.deepEqual(probe({ ...web, actions: [select, save, reload] })[1],
    { kind: "omit-selection", trial: { ...web, actions: [save, reload] } });
});
