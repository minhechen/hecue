import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const project of ["poster", "settings"]) {
  test(project + " preserves failed baselines, restores a patch and collects fresh evidence", async () => {
    test.setTimeout(120_000);
    const dir = mkdtempSync(join(tmpdir(), "hecue-delivery-"));
    const home = join(dir, "tasks");
    const bundle = join(dir, "export");
    const run = (...args: string[]) => spawnSync(process.execPath, ["tools/cli.ts", ...args], {
      env: { ...process.env, HECUE_HOME: home }, encoding: "utf8", timeout: 45000,
    });
    const call = (...args: string[]) => {
      const command = run(...args);
      expect(command.status, command.stderr).toBe(0);
      return JSON.parse(command.stdout);
    };
    try {
      const record = call("demo", project, "check");
      expect(record.releaseApproved).toBe(false);
      expect(record.builds.length).toBe(2);
      expect(record.builds[0].status).toBe("failed");
      const result = record.builds[1];
      expect(result.status).toBe(project === "poster" ? "pending" : "passed");
      if (project === "poster") {
        const summary = run("show", "check");
        expect(summary.status, summary.stderr).toBe(0);
        expect(summary.stdout).toContain("check · PENDING · preview");
        const candidate = summary.stdout.split("Candidate 1")[1];
        expect(candidate).toMatch(/F1\s+passed/);
        expect(candidate).toMatch(/F2\s+passed/);
        expect(candidate).toMatch(/U1\s+pending/);
        expect(candidate).toMatch(/V1\s+pending/);
      }
      expect(result.buildId).not.toEqual(record.builds[0].buildId);
      expect(call("replay", "check")).toEqual(record);
      expect(run("repair", "check").status).toBe(1);
      expect(run("export", "check", bundle, "--deny").status).toBe(1);
      expect(existsSync(bundle)).toBe(false);
      const exported = call("export", "check", bundle, "--approve");
      expect(exported.delivery).toBe(project === "poster" ? "preview" : "synthetic result");
      expect(run("export", "check", bundle, "--approve").status).toBe(1);
      expect(call("verify", bundle).results[1].buildId).toBe(result.buildId);
      const fresh = call("reproduce", bundle, join(dir, "fresh"));
      expect(fresh.results[1].fresh.map((item: {outcome: string}) => item.outcome)).toEqual(["met", "met"]);
      expect(fresh.results[0].fresh[0].outcome).toBe("violated");
      // Replacing the checksum of a misleading summary must not change the replayed decision.
      const json = join(bundle, "report.json");
      const manifest = join(bundle, "manifest.json");
      const original = readFileSync(json);
      const index = readFileSync(manifest);
      const inconsistent = JSON.parse(original.toString());
      inconsistent.builds[0].findings[0].status = "passed";
      inconsistent.releaseApproved = true;
      const body = Buffer.from(JSON.stringify(inconsistent));
      writeFileSync(json, body);
      const edited = JSON.parse(index.toString());
      const entry = edited.files.find((a: {file: string}) => a.file === "report.json");
      entry.sha256 = createHash("sha256").update(body).digest("hex");
      entry.bytes = body.length;
      writeFileSync(manifest, JSON.stringify(edited));
      expect(run("verify", bundle).stderr).toMatch(/Report differs/);
      writeFileSync(json, original);
      writeFileSync(manifest, index);
      const work = join(home, "check", result.attemptId, "build/index.html");
      const content = readFileSync(work);
      writeFileSync(work, "drift");
      const drift = call("inspect", "check");
      expect(drift.status).toBe("pending");
      expect(drift.builds[1].missing).toEqual([result.attemptId + "/build"]);
      writeFileSync(work, content);
      const patch = join(bundle, result.patch);
      writeFileSync(patch, readFileSync(patch, "utf8") + "\n");
      expect(run("verify", bundle).status).toBe(1);
      const file = result.artifacts.find((a: {sourceId?: string}) => a.sourceId)!.file;
      unlinkSync(join(home, "check", file));
      const reopened = call("inspect", "check");
      expect(reopened.builds[1].historicalStatus).toBe(result.status);
      expect(reopened.builds[1].missing).toEqual([file]);
      expect(reopened.status).toBe("pending");
      const preview = join(dir, "preview");
      expect(call("export", "check", preview, "--approve").delivery).toBe("preview");
      expect(run("verify", preview).status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
