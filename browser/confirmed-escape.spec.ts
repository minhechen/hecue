import { expect, test } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createProject } from "../tools/project/plan.ts";
import { challengeProject } from "../tools/project/challenge.ts";
import { append, load } from "../tools/runtime/journal.ts";
import { confirmComparison, strengthen } from "../tools/runtime/counterexample.ts";
import { dispatch } from "../tools/runtime/dispatch.ts";
import { deliverProject } from "../tools/runtime/deliver.ts";
import { exportBundle, report, verifyBundle } from "../tools/runtime/report.ts";

test("only an attributed escape on the measured build blocks verified delivery and survives offline replay", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hecue-escape-"));
  try {
    const home = join(dir, "tasks"), root = join(home, "escape");
    const source = (id: string, value: number) => {
      const path = join(dir, id);
      mkdirSync(path);
      writeFileSync(join(path, "page.html"), "<p>Ready</p><output>" + value + "</output>");
      return path;
    };
    const good = source("good", 5), bad = source("bad", 3), other = source("other", 1);
    const spec = { projectId: "cart", request: "Show the total after loading the basket.",
      files: ["page.html"], writable: ["page.html"], share: [],
      checks: [{ id: "ready", kind: "web", entry: "page.html", width: 400, height: 640,
        expectation: "Ready state.", actions: [], assertion: { selector: "p", property: "text", equals: "Ready" } }] };
    const h = await createProject(home, "escape", bad, spec);
    const approved = await append(root, h, { type: "approved", grant: "local", expires: Date.now() + 120000 });
    await dispatch(root, approved, ["--run"]);
    const measured = await load(root);
    const output = join(dir, "comparison");
    const result = await challengeProject(measured.state.plan, good, bad, output);
    expect(result.status).toBe("escaped");
    expect((await load(root)).digest).toBe(measured.digest);
    expect(await dispatch(root, measured, ["--action", "deliver"])).toMatchObject({ ready: true });
    const unrelated = join(dir, "unrelated");
    const wrong = await challengeProject(measured.state.plan, good, other, unrelated);
    const confirm = (data: typeof result) => confirmComparison(root, measured, output, data, "ready", "reviewer", "Incorrect total.");
    await expect(confirm(wrong)).rejects.toThrow(/current build/);
    await expect(confirm({ ...result, revision: 2 })).rejects.toThrow(/matching/);
    await expect(confirm({ ...result, criteriaDigest: "0".repeat(64) })).rejects.toThrow(/matching/);
    const held = await confirm(result);
    expect(held.state.receipts).toEqual(measured.state.receipts);
    expect(report(root, await load(root))).toMatchObject({ phase: "waiting", status: "failed", delivery: "preview" });
    expect(await dispatch(root, held, ["--action", "deliver"])).toMatchObject({ ready: false,
      reason: expect.stringContaining("confirmed defect"), outcome: { comparison: "counterexample", improved: [] } });
    await expect(deliverProject(root, held, join(dir, "blocked"), true)).rejects.toThrow();
    await expect(append(root, held, { type: "resumed", at: Date.now() })).rejects.toThrow(/confirmed/);
    const newRule = { ...spec.checks[0], id: "sum", expectation: "Read the actual sum.",
      assertion: { selector: "output", property: "text", equals: "5" } };
    const retry = (ref: string, rule: unknown, out: string) =>
      strengthen(root, held, ref, [rule], join(dir, out), "reviewer", "Check the actual sum.");
    await expect(retry(other, newRule, "drift")).rejects.toThrow(/same reference/);
    expect((await retry(good, { ...spec.checks[0], id: "also-ready" }, "weak")).detected).toBe(false);
    const improved = await retry(good, newRule, "improved");
    expect(improved).toMatchObject({ detected: true, revision: 2, previous: held.digest, deliveryHeld: true });
    expect((await load(root)).digest).toBe(held.digest);
    const proposed = JSON.parse(readFileSync(join(dir, "improved/proposed-checks.json"), "utf8"));
    expect(proposed.checks).toEqual([...spec.checks, newRule]);
    const bundle = join(dir, "export");
    exportBundle(root, held, bundle, true);
    await verifyBundle(bundle);
    await expect(verifyBundle(bundle, join(dir, "restore"), true)).rejects.toThrow(/passing/);
    const evidence = join(bundle, held.state.counterexample!.artifacts[0]!.file);
    expect(JSON.parse(readFileSync(evidence, "utf8")).rejected.buildId).toBe(measured.state.receipts[0]!.manifest);
    writeFileSync(evidence, "{}");
    await expect(verifyBundle(bundle)).rejects.toThrow(/drift/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
