import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectSpec } from "@hecue/contracts";
import { manifest } from "../tools/host/workspace.ts";

const spec: ProjectSpec = {
  projectId: "reading-list", request: "Remember a book after a service restart.",
  files: ["src/main.ts", "src/storage.ts"], share: [], writable: ["src/storage.ts"],
  build: { entry: "src/main.ts", output: "gen/main.cjs", format: "cjs", platform: "node" },
  checks: [{
    id: "book", expectation: "Reopen the stored book.", kind: "service", entry: "gen/main.cjs",
    requests: [
      { method: "POST", path: "/books", body: '{"title":"Emma"}', status: 201, response: "saved", restart: false },
      { method: "GET", path: "/books", body: "", status: 200, response: '[{"title":"Emma"}]', restart: true },
    ],
    database: { table: "books", columns: ["title"], rows: [["Emma"]] },
  }],
};

const main = `
  import { createServer } from "node:http";
  import { save, list } from "./storage";
  createServer(async (req, res) => {
    if (req.method === "GET") return res.end(JSON.stringify(list()));
    let body = "";
    for await (const part of req) body += part;
    save(JSON.parse(body).title);
    res.writeHead(201).end("saved");
  }).listen(process.env.HECUE_SOCKET);
`;
const store = `
  import { DatabaseSync } from "node:sqlite";
  const db = new DatabaseSync(process.env.HECUE_DB!);
  db.exec("CREATE TABLE IF NOT EXISTS books(title TEXT)");
  export const save = (title: string) => db.prepare("INSERT INTO books VALUES(?)").run(title);
  export const list = () => db.prepare("SELECT title FROM books").all();
`;

test("offline service delivery measures compile failure, lost storage and actual persistence", () => {
  test.skip(process.platform !== "darwin", "Native service isolation requires macOS");
  const dir = mkdtempSync(join(tmpdir(), "hecue-http-delivery-"));
  const home = join(dir, "tasks");
  const recipe = join(dir, "project.json");
  const bundle = join(dir, "bundle");
  const restored = join(dir, "restored");
  const cli = (...args: string[]) => spawnSync(process.execPath, ["tools/cli.ts", ...args], {
    env: { HOME: dir, HECUE_HOME: home, PATH: "/usr/bin:/bin", TMPDIR: dir },
    timeout: 25_000, encoding: "utf8",
  });
  function run(...args: string[]) {
    const result = cli(...args);
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  }
  function project(name: string, source: string) {
    const root = join(dir, name);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/main.ts"), main);
    writeFileSync(join(root, "src/storage.ts"), source);
    return root;
  }
  try {
    writeFileSync(recipe, JSON.stringify(spec));
    const original = project("original", "export const save = ;");
    const lost = project("lost", store.replace("process.env.HECUE_DB!", '":memory:"'));
    const fixed = project("fixed", store);
    const prior = manifest(original);
    run("project", "books", original, recipe);
    run("approve", "books");
    const baseline = run("run", "books");
    expect(baseline.status).toBe("failed");
    expect(baseline.builds[0].findings).toMatchObject([
      { criterionId: "compile", status: "failed" }, { criterionId: "book", status: "pending" },
    ]);
    expect(baseline.builds[0].review.evidence).toHaveLength(1);
    const volatile = run("repair", "books", lost);
    expect(volatile.builds[1].findings).toMatchObject([
      { criterionId: "compile", status: "passed" }, { criterionId: "book", status: "failed" },
    ]);
    const report = run("repair", "books", fixed);
    expect(report).toMatchObject({ status: "passed", phase: "finished", releaseApproved: false });
    expect(report.builds[2].buildId).toBe(manifest(fixed));
    expect(manifest(original)).toBe(prior);
    expect(run("replay", "books")).toEqual(report);
    run("export", "books", bundle, "--approve");
    expect(run("verify", bundle).results).toHaveLength(3);
    const fresh = run("reproduce", bundle, join(dir, "repeat"));
    expect(fresh.results[0].fresh).toEqual([{ criterionId: "compile", outcome: "violated" }]);
    expect(fresh.results[2].fresh).toEqual([
      { criterionId: "compile", outcome: "met" }, { criterionId: "book", outcome: "met" },
    ]);
    run("restore", bundle, restored);
    expect(manifest(restored)).toBe(manifest(fixed));
    expect(existsSync(join(restored, "gen"))).toBe(false);
    const path = report.builds[2].attemptId + "/evidence/book.json";
    const record = JSON.parse(readFileSync(join(bundle, path), "utf8"));
    expect(record.reading).toMatchObject({ rows: [["Emma"]], responses: [
      { status: 201, body: "saved" }, { status: 200, body: '[{"title":"Emma"}]', restarted: true },
    ] });
    record.reading.rows = [];
    writeFileSync(join(bundle, path), JSON.stringify(record));
    expect(cli("verify", bundle).status).toBe(1);
    expect(cli("restore", bundle, join(dir, "other")).status).toBe(1);
    writeFileSync(join(home, "books", path), JSON.stringify(record));
    expect(run("inspect", "books")).toMatchObject({ status: "pending", delivery: "preview" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
