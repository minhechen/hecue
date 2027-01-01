import { expect, test } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyProject } from "../tools/project/observe.ts";
import { createProject } from "../tools/project/plan.ts";
import { append, load } from "../tools/runtime/journal.ts";
import { deliverProject } from "../tools/runtime/deliver.ts";
import { report } from "../tools/runtime/report.ts";
import { perform } from "../tools/runtime/run.ts";

const spec = {
  projectId: "profile", request: "Save the entered name when the user clicks Save.",
  files: ["index.html"], writable: ["index.html"], share: [],
  checks: [{
    kind: "web", id: "save", expectation: "The saved name is visible.",
    width: 360, height: 640, entry: "index.html",
    actions: [{ action: "fill", selector: "input", value: "Ada" }, { action: "click", selector: "button" }],
    assertion: { selector: "output", property: "text", equals: "Ada" },
  }],
};

function project(home: string, version: "overflow" | "correct" | "premature") {
  const dir = join(home, version);
  mkdirSync(dir);
  writeFileSync(join(dir, "index.html"), `<!doctype html>
    <style>body{margin:0}button{width:90px;height:44px}aside{width:${version === "overflow" ? "640px" : "100%"}}</style>
    <input aria-label="Name"><button>Save</button>
    <aside hidden>Unsaved changes</aside><output>Empty</output>
    <script>
      const field = document.querySelector("input");
      const draft = document.querySelector("aside");
      const saved = document.querySelector("output");
      field.oninput = () => {
        draft.hidden = false;
        ${version === "premature" ? "saved.textContent = field.value;" : ""}
      };
      document.querySelector("button").onclick = () => {
        saved.textContent = field.value || "Empty";
        draft.hidden = true;
      };
    </script>`);
  return dir;
}

async function measure(home: string, source: string, policy: "strict-v1" | "observe-v1") {
  const root = join(home, policy);
  const planned = await createProject(home, policy, source, spec, undefined, undefined, policy);
  const granted = await append(root, planned, { type: "approved", grant: "local", expires: Date.now() + 120000 });
  const baseline = await perform(root, granted);
  return { root, baseline };
}

test("strict review catches an intermediate overflow, verifies the corrected handoff and rejects altered evidence", async () => {
  const home = mkdtempSync(join(tmpdir(), "hecue-quality-"));
  try {
    const { root, baseline } = await measure(home, project(home, "overflow"), "strict-v1");
    expect(report(root, baseline)).toMatchObject({ status: "failed", phase: "ready" });
    const { plan, receipts } = baseline.state;
    const first = receipts[0]!;
    expect(first.review.evidence.map(e => [e.criterionId, e.outcome])).toEqual([
      ["save", "met"], ["experience-review", "violated"], ["acceptance-review", "met"],
    ]);
    expect(verifyProject(root, first, plan)).toMatchObject({
      experience: "review", acceptance: "sensitive",
      cases: [{ steps: [0, 1, 2], screenshotStep: 1, findings: [
        { step: 1, code: "page-overflow", target: "html", actual: 280, expected: 0 },
      ] }],
    });
    const prefix = join(root, first.review.task.attemptId, "evidence/save");
    const proof = readFileSync(prefix + ".review.png");
    const final = readFileSync(prefix + ".png");
    expect(proof.subarray(1, 4).toString()).toBe("PNG");
    expect(proof.equals(final)).toBe(false);

    await perform(root, baseline, { kind: "handoff", directory: project(home, "correct") });
    const history = await load(root);
    expect(report(root, history)).toMatchObject({ status: "passed", phase: "finished" });
    const fixed = history.state.receipts[1]!;
    expect(verifyProject(root, fixed, plan)).toMatchObject({
      experience: "clear", acceptance: "sensitive", cases: [{ findings: [], screenshotStep: null }],
    });
    expect(fixed.artifacts.map(a => a.file.split("/").at(-1))).toEqual([
      "change.patch", "save.json", "save.png", "experience-review.json", "acceptance-review.json",
    ]);
    const evidence = fixed.review.evidence.map(e =>
      e.criterionId === "experience-review" ? { ...e, reviewerId: "web-observer" } : e);
    expect(() => verifyProject(root, { ...fixed, review: { ...fixed.review, evidence } }, plan))
      .toThrow(/Review does not match project evidence/);

    const file = join(root, fixed.review.task.attemptId, "evidence/save.json");
    const record = JSON.parse(readFileSync(file, "utf8"));
    expect(record.quality.trials.map((trial: { kind: string }) => trial.kind)).toEqual(["omit-action", "omit-fill"]);
    record.quality.trials.pop();
    writeFileSync(file, JSON.stringify(record));
    expect(() => verifyProject(root, fixed, plan)).toThrow(/Invalid project review evidence/);
    writeFileSync(prefix + ".review.png", final);
    expect(() => verifyProject(root, first, plan)).toThrow(/evidence file mismatch/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("a preview that already matches before Save is weak even when dropping the input changes the result", async () => {
  const home = mkdtempSync(join(tmpdir(), "hecue-preview-"));
  try {
    const source = project(home, "premature");
    for (const policy of ["observe-v1", "strict-v1"] as const) {
      const { root, baseline } = await measure(join(home, "tasks"), source, policy);
      const result = report(root, baseline);
      expect(result.status).toBe(policy === "strict-v1" ? "failed" : "passed");
      if (policy === "observe-v1") {
        const exported = await deliverProject(root, baseline, join(home, "delivery"), true);
        expect(exported).toMatchObject({ status: "passed", changed: false, humanAcceptance: "pending",
          review: { acceptance: "review", cases: [{ id: "save", sensitivity: "weak" }] } });
        expect(exported.next).toMatch(/Inspect flagged checks/);
      }
      expect(result.builds[0]!.quality).toMatchObject({
        policy, experience: "clear", acceptance: "review", needsReview: ["save"],
        cases: [{ sensitivity: "weak", trials: [
          { kind: "omit-action", outcome: "survived" }, { kind: "omit-fill", outcome: "detected" },
        ] }],
      });
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("an oversized state leaves advisory checks intact and stops an inconclusive strict repair", async () => {
  const home = mkdtempSync(join(tmpdir(), "hecue-limit-"));
  try {
    const source = project(home, "correct");
    const file = join(source, "index.html");
    writeFileSync(file, readFileSync(file, "utf8") + '<span role="button">Action</span>'.repeat(129));
    for (const policy of ["observe-v1", "strict-v1"] as const) {
      const { root, baseline } = await measure(join(home, "tasks"), source, policy);
      const result = report(root, baseline);
      expect(result.builds[0]!.quality).toMatchObject({ experience: "incomplete", acceptance: "review",
        cases: [{ sensitivity: "unavailable" }] });
      expect(result.status).toBe(policy === "observe-v1" ? "passed" : "failed");
      if (policy === "strict-v1") {
        expect(result.phase).toBe("waiting");
        await expect(perform(root, baseline, { kind: "handoff", directory: source })).rejects.toThrow(/Acceptance checks/);
        await expect(append(root, baseline, { type: "resumed", at: Date.now() })).rejects.toThrow(/Acceptance checks/);
        expect((await load(root)).state.builds).toBe(0);
      }
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});
