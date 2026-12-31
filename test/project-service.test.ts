import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProject } from "@hecue/contracts";

const request = { method: "GET", path: "/items", body: "", response: "[]", status: 200, restart: false };
const check = { id: "listed", kind: "service", expectation: "Return stored items.", entry: "server.cjs",
  requests: [request], database: { table: "items", columns: ["title"], rows: [["North"]] } };
const spec = { projectId: "items", request: "Persist items", files: ["src/server.ts"],
  share: [], writable: ["src/server.ts"], checks: [check],
  build: { entry: "src/server.ts", output: "server.cjs", format: "cjs", platform: "node" } };

test("a service can execute a frozen build and inspect typed SQLite rows without arbitrary URLs, scripts or SQL", () => {
  assert.deepEqual(parseProject(spec), spec);
  for (const edit of [{ path: "//example.com" }, { path: "https://example.com" }, { path: "/bad\n" },
    { body: "unexpected" }, { restart: true }, { status: 0 }]) {
    assert.throws(() => parseProject({ ...spec, checks: [{ ...check, requests: [{ ...request, ...edit }] }] }));
  }
  for (const edit of [{ table: "bad name" }, { columns: ["title", "title"] }, { rows: [[1, 2]] }]) {
    assert.throws(() => parseProject({ ...spec, checks: [{ ...check, database: { ...check.database, ...edit } }] }));
  }
  for (const edit of [{ entry: "other.js" }, { output: "src/server.ts" }, { platform: "browser" }, { format: "iife" }]) {
    assert.throws(() => parseProject({ ...spec, build: { ...spec.build, ...edit } }));
  }
});
