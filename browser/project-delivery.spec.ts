import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manifest } from "../tools/host/workspace.ts";
import { readReport } from "../tools/sdk.ts";

test("a new project uses its own checks, delivers to a fresh directory and loses approval on evidence drift", () => {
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
    rmSync(join(home, "sum", file));
    expect(run("dispatch", "sum", "--action", "deliver").ready).toBe(false);
    expect(run("dispatch", "sum", "--run")).toMatchObject({
      effect: "stopped", decision: { reason: "missing-evidence" }, outcome: { improved: [], status: "pending" },
    });
    expect(run("inspect", "sum")).toMatchObject({ status: "pending", delivery: "preview" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
