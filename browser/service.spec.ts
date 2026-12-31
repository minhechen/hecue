import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServiceCheck } from "@hecue/contracts";
import { manifest } from "../tools/host/workspace.ts";
import { judgeService, observeService } from "../tools/project/service.ts";

test.skip(process.platform !== "darwin", "Native service isolation requires macOS");

const check: ServiceCheck = {
  kind: "service", id: "keep", expectation: "Save one item and read it after restarting.",
  entry: "server.cjs", requests: [
    { method: "GET", path: "/tasks", body: "", status: 200, response: "[]", restart: false },
    { method: "POST", path: "/tasks", body: '{"title":"Pack"}', status: 201, response: "created", restart: false },
    { method: "GET", path: "/tasks", body: "", status: 200, response: '[{"title":"Pack"}]', restart: true },
  ],
  database: { table: "tasks", columns: ["title"], rows: [["Pack"]] },
};
const code = `
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.env.HECUE_DB);
  db.exec("CREATE TABLE IF NOT EXISTS tasks(title TEXT)");
  if (process.permission.has('fs.write', process.cwd()) || process.permission.has('child') ||
      process.permission.has('worker') || process.env.HECUE_HOME) throw Error("Unexpected permission");
  let calls = 0;
  require("node:http").createServer(async (req, res) => {
    if (++calls > 2) { res.writeHead(409); return res.end("No restart"); }
    if (req.method === "GET") return res.end(JSON.stringify(db.prepare("SELECT title FROM tasks").all()));
    let body = "";
    for await (const chunk of req) body += chunk;
    db.prepare("INSERT INTO tasks(title) VALUES(?)").run(JSON.parse(body).title);
    res.writeHead(201);
    res.end("created");
  }).listen(process.env.HECUE_SOCKET);
`;

let dir: string;
test.beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "hecue-service-case-")); });
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function observe(program: string, signal = new AbortController().signal) {
  writeFileSync(join(dir, check.entry), program);
  const digest = manifest(dir);
  try { return await observeService(check, dir, signal, digest); }
  finally { expect(manifest(dir)).toBe(digest); }
}

test("private HTTP traffic, durable SQLite rows and fresh state across independent cases", async () => {
  for (const program of [code, code.replace("CREATE TABLE", "PRAGMA journal_mode=WAL; CREATE TABLE")]) {
    const reading = await observe(program);
    expect(judgeService(check, reading)).toBe(true);
    expect(reading.rows).toEqual([["Pack"]]);
    expect(reading.responses.at(-1)?.restarted).toBe(true);
  }
});

test("matching HTTP replies cannot replace an independent database read", async () => {
  const result = await observe(code.replace("JSON.parse(body).title", "'Lost'")
    .replace("SELECT title FROM tasks", "SELECT 'Pack' AS title FROM tasks"));
  expect(result.rows).toEqual([["Lost"]]);
  expect(result.responses.at(-1)?.body).toBe('[{"title":"Pack"}]');
  expect(judgeService(check, result)).toBe(false);
  const noStore = await observe(code.replace("process.env.HECUE_DB", "':memory:'"));
  expect(noStore.rows).toBeNull();
  expect(noStore.responses.at(-1)?.body).toBe("[]");
  expect(judgeService(check, noStore)).toBe(false);
});

test("a server using conventional environment names can open the same isolated store", async () => {
  const reading = await observe(code.replace("HECUE_SOCKET", "PORT || 8080").replace("HECUE_DB", "DB_PATH"));
  expect(judgeService(check, reading)).toBe(true);
});

test("service cancellation and startup failures never count as successful readings", async () => {
  await expect(observe("process.exit(1)")).rejects.toThrow(/exited/);
  await expect(observe("setInterval(() => {}, 1000)", AbortSignal.timeout(100))).rejects.toThrow(/timeout|abort/i);
  await expect(observe(code.replace('res.end("created")', 'res.end("x".repeat(65537))'))).rejects.toThrow(/limit/);
});

test("one wrong write is detected even when no rows were expected", async () => {
  const reading = await observe(code);
  const none = { ...check, database: { table: "tasks", columns: ["title"], rows: [] } };
  expect(judgeService(none, reading)).toBe(false);
  const missingTable = { ...check, database: { table: "missing", columns: ["title"], rows: [] } };
  const result = await observeService(missingTable, dir, new AbortController().signal, manifest(dir));
  expect(result.rows).toBeNull();
  expect(judgeService(missingTable, result)).toBe(false);
  const missingColumn = { ...check, database: { table: "tasks", columns: ["other"], rows: [] } };
  const fields = await observeService(missingColumn, dir, new AbortController().signal, manifest(dir));
  expect(fields.rows).toBeNull();
  expect(judgeService(missingColumn, fields)).toBe(false);
});
