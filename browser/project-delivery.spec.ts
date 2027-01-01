import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manifest } from "../tools/host/workspace.ts";
import { readReport } from "../tools/sdk.ts";

test("a new project uses its own checks, delivers to a fresh directory and loses approval on evidence drift", () => {
  test.setTimeout(120_000);
  test.skip(process.platform !== "darwin", "Native project isolation requires macOS");
  const dir = mkdtempSync(join(tmpdir(), "hecue-delivery-"));
  const home = join(dir, "tasks");
  const original = join(dir, "source");
  const proposal = join(dir, "proposal");
  const recipe = join(dir, "spec.json");
  const bundle = join(dir, "bundle");
  const target = join(dir, "target");
  const spec = {
    projectId: "poster", request: "Show totals in both the CLI and the browser.",
    files: ["total.mjs", "bin/show.mjs", "page.html"], writable: ["total.mjs"], share: ["total.mjs"],
    checks: [
      { id: "total", kind: "node", expectation: "Print the total.", entry: "bin/show.mjs",
        stdin: "", stdout: "6\n", stderr: "", args: [], exitCode: 0 },
      { id: "view", kind: "web", expectation: "Display the total.", entry: "page.html",
        width: 375, height: 640, actions: [], assertion: { selector: "output", property: "text", equals: "12" } },
    ],
  };
  const execute = (...args: string[]) => spawnSync(process.execPath, ["tools/cli.ts", ...args], {
    encoding: "utf8", timeout: 25_000, env: { ...process.env, HECUE_HOME: home },
  });
  function run(...args: string[]) {
    const result = execute(...args);
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  }
  try {
    writeFileSync(recipe, JSON.stringify(spec));
    for (const root of [original, proposal]) {
      mkdirSync(join(root, "bin"), { recursive: true });
      writeFileSync(join(root, "total.mjs"), "export const total = (x,y) => x " + (root === original ? "-" : "+") + " y;\n");
      writeFileSync(join(root, "bin/show.mjs"), "import {total} from '../total.mjs'; console.log(total(2,4));");
      writeFileSync(join(root, "page.html"), '<output></output><script type="module">import {total} from "./total.mjs";'
        + 'document.querySelector("output").textContent = total(7,5)</script>');
    }
    const prior = manifest(original);
    run("project", "sum", original, recipe);
    run("approve", "sum");
    const preview = run("dispatch", "sum");
    expect(preview).toMatchObject({ effect: "preview", decision: { step: "baseline" }, attempts: [] });
    expect(run("dispatch", "sum", "--action", "repair", "--run", "--proposal", proposal))
      .toMatchObject({ digest: preview.digest, effect: "outside-selection", attempts: [] });
    const baseline = run("run", "sum");
    expect(run("dispatch", "sum", "--action", "verify", "--run")).toMatchObject({
      effect: "outside-selection", digest: baseline.digest, attempts: [], mayRunWithinSelection: false,
    });
    expect(run("dispatch", "sum", "--run")).toMatchObject({ effect: "needs-proposal", digest: baseline.digest });
    expect(baseline.builds[0].findings.map((f: { status: string }) => f.status)).toEqual(["failed", "failed"]);
    expect(execute("show", "sum").stdout).toContain("Unexpected text. See " + baseline.builds[0].attemptId + "/evidence/view.json");
    run("export", "sum", bundle + "-failed", "--approve");
    expect(execute("restore", bundle + "-failed", target).stderr).toMatch(/passing project/);
    const report = run("repair", "sum", proposal);
    const complete = run("dispatch", "sum", "--run");
    expect(complete).toMatchObject({ effect: "stopped", decision: { reason: "finished" }, digest: report.digest,
      outcome: { improved: ["total", "view"], releaseApproved: false } });
    expect(run("dispatch", "sum", "--action", "deliver").ready).toBe(true);
    expect(report).toMatchObject({ mode: "project", status: "passed", phase: "finished", releaseApproved: false });
    expect(readReport(report).mode).toBe("project");
    expect(run("replay", "sum")).toEqual(report);
    expect(manifest(original)).toBe(prior);
    expect(report.builds[1].buildId).toBe(manifest(proposal));
    run("export", "sum", bundle, "--approve");
    expect(run("verify", bundle).results).toHaveLength(2);
    const fresh = run("reproduce", bundle, join(dir, "fresh"));
    expect(fresh.results[1].fresh).toEqual([{ criterionId: "total", outcome: "met" }, { criterionId: "view", outcome: "met" }]);
    expect(run("restore", bundle, target).buildId).toBe(manifest(proposal));
    expect(manifest(target)).toBe(manifest(proposal));
    expect(readdirSync(target).sort()).toEqual(["bin", "page.html", "total.mjs"]);
    expect(execute("restore", bundle, target).status).toBe(1);
    const file = report.builds[1].attemptId + "/evidence/total.json";
    const evidence = join(bundle, file);
    expect(JSON.parse(readFileSync(evidence, "utf8")).reading.stdout).toBe("6\n");
    writeFileSync(evidence, "{}");
    expect(execute("verify", bundle).stderr).toMatch(/drift/);
    expect(execute("restore", bundle, target + "-other").status).toBe(1);
    const path = join(home, "sum", file);
    const recorded = readFileSync(path);
    rmSync(path);
    expect(run("dispatch", "sum", "--action", "deliver").ready).toBe(false);
    expect(run("dispatch", "sum")).toMatchObject({
      effect: "preview", decision: { reason: "missing-evidence" }, outcome: { improved: [], status: "pending" },
    });
    expect(run("dispatch", "sum", "--action", "verify", "--run")).toMatchObject({
      effect: "stopped", decision: { reason: "missing-evidence" }, outcome: { improved: [], status: "pending" },
    });
    expect(run("inspect", "sum")).toMatchObject({ digest: report.digest, status: "pending", delivery: "preview" });
    // Different bytes cannot be replaced automatically, even with a valid grant.
    writeFileSync(path, "{}");
    expect(run("dispatch", "sum", "--run")).toMatchObject({ digest: report.digest, decision: { reason: "missing-evidence" } });
    expect(readFileSync(path, "utf8")).toBe("{}");
    rmSync(path);
    expect(run("dispatch", "sum", "--run")).toMatchObject({
      effect: "remeasured", attempts: [], decision: { reason: "finished" }, outcome: { status: "passed" },
    });
    const recovered = run("inspect", "sum");
    expect(recovered.builds).toEqual(report.builds);
    expect(recovered.attempts).toEqual(report.attempts);
    expect(recovered.remeasurements).toHaveLength(1);
    expect(recovered.remeasurements[0]).toMatchObject({ matched: true, attempts: [{
      attemptId: report.builds[1].attemptId, buildId: report.builds[1].buildId, artifacts: [{ file }],
    }] });
    expect(recovered.cost.spentMs).toBe(report.cost.spentMs + recovered.remeasurements[0].elapsedMs);
    expect(readFileSync(path)).toEqual(recorded);
    expect(run("replay", "sum")).toEqual(recovered);
    expect(run("dispatch", "sum", "--action", "deliver").ready).toBe(true);
    run("export", "sum", bundle + "-recovered", "--approve");
    expect(run("verify", bundle + "-recovered").results).toHaveLength(2);
    rmSync(path);
    expect(run("dispatch", "sum", "--run")).toMatchObject({
      digest: recovered.digest, effect: "stopped", decision: { reason: "missing-evidence" }, outcome: { status: "pending" },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a fresh reading with a different digest leaves evidence missing and cannot trigger a writer or repeat", () => {
  test.skip(process.platform !== "darwin", "Native project isolation requires macOS");
  const dir = mkdtempSync(join(tmpdir(), "hecue-changing-reading-"));
  const home = join(dir, "tasks");
  const run = (command: string, ...args: string[]) => {
    const result = spawnSync(process.execPath, ["tools/cli.ts", command, "clock", ...args], {
      encoding: "utf8", timeout: 20_000, env: { ...process.env, HECUE_HOME: home },
    });
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  };
  try {
    writeFileSync(join(dir, "time.js"), "console.log(Date.now());");
    const spec = join(dir, "clock.json");
    writeFileSync(spec, JSON.stringify({
      projectId: "clock", request: "Print a fixed test value.", files: ["time.js"], writable: ["time.js"], share: [],
      checks: [{ id: "time", kind: "node", expectation: "The value is zero.", entry: "time.js",
        stdin: "", stdout: "0\n", stderr: "", args: [], exitCode: 0 }],
    }));
    run("project", dir, spec);
    run("approve");
    const baseline = run("run");
    expect(baseline.status).toBe("failed");
    const dirOfProof = join(home, "clock", baseline.builds[0].attemptId, "evidence");
    rmSync(join(dirOfProof, "time.json"));
    expect(run("dispatch")).toMatchObject({ recovery: "remeasure", effect: "preview" });
    // Both timestamps violate the check. An identical verdict still does not
    // authorize replacing the first observation with a different value.
    const repeated = run("dispatch", "--run");
    expect(repeated).toMatchObject({ effect: "stopped", attempts: [], remeasurement: { matched: false },
      decision: { reason: "missing-evidence" } });
    expect(readdirSync(dirOfProof)).not.toContain("time.json");
    expect(run("dispatch", "--run")).toMatchObject({ digest: repeated.digest, effect: "stopped",
      recovery: "inspect-evidence", attempts: [] });
    expect(run("dispatch", "--action", "deliver").ready).toBe(false);
    const final = run("inspect");
    expect(final.attempts).toEqual(baseline.attempts);
    expect(final.remeasurements).toHaveLength(1);
    expect(final.cost.spentMs).toBeGreaterThan(baseline.cost.spentMs);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
