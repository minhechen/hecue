import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manifest } from "../tools/host/workspace.ts";
import { deliverProject } from "../tools/runtime/deliver.ts";
import { describe } from "../tools/runtime/evidence.ts";
import { append, load } from "../tools/runtime/journal.ts";

test.skip(process.platform !== "darwin", "Native project isolation requires macOS");
let dir: string;
test.beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), "hecue-local-delivery-"))); });
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

function project(baseline: string) {
  const home = join(dir, "tasks");
  const root = join(home, "sample");
  const proposal = join(dir, "proposal");
  const input = join(dir, "input");
  const spec = join(dir, "spec.json");
  const destination = join(dir, "delivery");
  const env = { HOME: dir, HECUE_HOME: home, NODE_COMPILE_CACHE: join(dir, "compile"), PATH: "/usr/bin:/bin" };
  function execute(...args: string[]) {
    return spawnSync(process.execPath, ["tools/cli.ts", ...args], { env, timeout: 30000, encoding: "utf8" });
  }
  function run(...args: string[]) {
    const value = execute(...args);
    expect(value.status, value.error?.message ?? value.stderr).toBe(0);
    return JSON.parse(value.stdout);
  }
  function denied(...args: string[]) {
    const value = execute(...args);
    expect(value.status, value.error?.message ?? value.stdout).toBe(1);
    expect(value.stdout).toBe("");
    return value.stderr;
  }
  mkdirSync(input);
  mkdirSync(proposal);
  writeFileSync(join(input, "total.mjs"), baseline);
  writeFileSync(join(proposal, "total.mjs"), "export const total = (a, b) => a + b;");
  writeFileSync(spec, JSON.stringify({
    projectId: "total", request: "Return the sum of two numbers.", files: ["total.mjs"], writable: ["total.mjs"], share: [],
    checks: [{ kind: "module", id: "sum", expectation: "Return seven for three plus four.", entry: "total.mjs",
      exportName: "total", arguments: "[3, 4]", result: "7" }],
  }));
  run("project", "sample", input, spec);
  run("approve", "sample");
  const first = run("run", "sample");
  return { run, denied, first, root, home, destination, proposal };
}

test("local delivery restores the accepted build and remeasures the entire history without changing the task", () => {
  const { run, denied, first, root, home, destination, proposal } = project("export const total = (a, b) => a - b;");
  const deliver = ["deliver", "sample", destination, "--approve"];
  expect(first.status).toBe("failed");
  expect(denied(...deliver)).toMatch(/finished, passing/);
  const accepted = run("repair", "sample", proposal);
  expect(denied("deliver", "sample", destination, "--yes")).toMatch(/--approve/);
  const alias = join(dir, "alias");
  symlinkSync(home, alias);
  expect(denied("deliver", "sample", join(alias, "other"), "--approve")).toMatch(/outside task storage/);
  expect(existsSync(join(home, "other"))).toBe(false);
  expect(existsSync(destination)).toBe(false);
  const receipt = run(...deliver);
  const bundle = join(destination, "bundle");
  expect(receipt).toMatchObject({
    mode: "project", taskId: "sample", status: "passed", modelCalls: 0, releaseApproved: false,
    changed: true, improved: ["sum"], regressed: [], humanAcceptance: "pending",
    sequence: accepted.sequence, digest: accepted.digest, buildId: manifest(proposal),
    destination, bundle, restored: join(destination, "restored"), reproduced: join(destination, "reproduced"),
    manifest: describe(bundle, "manifest.json").sha256, results: [
      { buildId: first.builds[0].buildId, restored: true, fresh: [{ criterionId: "sum", outcome: "violated" }] },
      { buildId: manifest(proposal), restored: true, fresh: [{ criterionId: "sum", outcome: "met" }] },
    ],
  });
  expect(manifest(receipt.restored)).toBe(receipt.buildId);
  expect(run("inspect", "sample")).toEqual(accepted);
  expect(denied(...deliver)).toMatch(/EEXIST/);
  expect(JSON.parse(readFileSync(join(destination, "receipt.json"), "utf8"))).toEqual(receipt);
  const missing = join(root, first.builds[0].attemptId, "evidence", "sum.json");
  renameSync(missing, missing + ".held");
  const retry = join(dir, "retry");
  expect(denied("deliver", "sample", retry, "--approve")).toMatch(/Missing or changed evidence/);
  renameSync(missing + ".held", missing);
  run("revoke", "sample");
  expect(denied("deliver", "sample", retry, "--approve")).toMatch(/valid task grant/);
  expect(existsSync(retry)).toBe(false);
});

test("a different historical reading blocks delivery even when the failure verdict is unchanged", () => {
  // Each run has a distinct temporary working directory. Both baseline readings fail the same check.
  const { run, denied, destination, proposal } = project("export const total = () => process.cwd();");
  expect(run("repair", "sample", proposal).status).toBe("passed");
  expect(denied("deliver", "sample", destination, "--approve")).toMatch(/reproduction.*Fresh project reading differs.*sum/);
  expect(existsSync(join(destination, "reproduced/evidence-0/sum.json"))).toBe(true);
  expect(existsSync(join(destination, "restored"))).toBe(false);
  expect(existsSync(join(destination, "receipt.json"))).toBe(false);
});

test("revocation while a baseline-only delivery is replaying prevents the final receipt", async () => {
  const { first, root, destination } = project("await new Promise(r => setTimeout(r, 500)); export const total = (a, b) => a + b;");
  expect(first.status).toBe("passed");
  const initial = await load(root);
  const delivery = deliverProject(root, initial, destination, true);
  const rejected = expect(delivery).rejects.toThrow(/Task changed during delivery/);
  await append(root, initial, { type: "revoked", at: Date.now() });
  await rejected;
  expect(existsSync(join(destination, "restored"))).toBe(false);
  expect(existsSync(join(destination, "receipt.json"))).toBe(false);
});
