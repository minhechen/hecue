import { expect, test } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseProject, type WebCheck } from "@hecue/contracts";
import { manifest } from "../tools/host/workspace.ts";
import { challengeProject } from "../tools/project/challenge.ts";
import { projectPlan } from "../tools/project/plan.ts";
import { describe } from "../tools/runtime/evidence.ts";

const files = ["index.html", "src/note.js"];
const saved: WebCheck = {
  id: "saved", kind: "web", expectation: "Display the saved name after reload.", entry: "index.html",
  width: 375, height: 700, actions: [{ action: "fill", selector: "input", value: "June" },
    { action: "click", selector: "button" }, { action: "reload" }],
  assertion: { selector: "output", property: "text", equals: "June" },
};
const spec = parseProject({ projectId: "names", request: "Keep names across reloads.", files, share: files,
  writable: ["src/note.js"], checks: [saved] });
const strict = projectPlan("names", "0".repeat(64), spec, undefined, undefined, undefined, "strict-v1");

function fixtures() {
  const dir = mkdtempSync(join(tmpdir(), "hecue-pair-"));
  function create(name: string, code: string) {
    const path = join(dir, name);
    mkdirSync(join(path, "src"), { recursive: true });
    writeFileSync(join(path, "index.html"), '<input><button>Save</button><output>Empty</output><b>Ready</b>'
      + '<script src="src/note.js"></script>');
    writeFileSync(join(path, "src/note.js"), code);
    return path;
  }
  const good = create("good", `
    const out = document.querySelector("output");
    out.textContent = localStorage.name || "Empty";
    document.querySelector("button").onclick = () => localStorage.name = document.querySelector("input").value;`);
  const bad = create("bad", 'document.querySelector("button").onclick = () => document.querySelector("output").textContent = "June";');
  return { dir, good, bad, create };
}

test("the original check detects lost persistence, while a static label lets the same regression escape", async () => {
  const { dir, good, bad } = fixtures();
  try {
    const output = join(dir, "evidence");
    const sources = [manifest(good), manifest(bad)];
    const result = await challengeProject(strict, good, bad, output);
    expect(result).toMatchObject({ status: "detected", detectedBy: [{ criterionId: "saved", category: "authored" }],
      reference: { buildId: sources[0], status: "passed" }, rejected: { buildId: sources[1], status: "failed" } });
    expect(result.criteriaDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(strict.criteria).toHaveLength(3);
    for (const side of [result.reference, result.rejected]) {
      expect(side.results).toHaveLength(1);
      const artifacts = side.results[0]!.evidence;
      expect(artifacts).toHaveLength(2);
      for (const item of artifacts) expect(describe(output, item.file)).toEqual(item);
    }
    expect(JSON.parse(readFileSync(join(output, "challenge.json"), "utf8"))).toEqual(result);
    const weak = projectPlan("names", strict.inputDigest, { ...spec, checks: [
      { ...saved, assertion: { selector: "b", property: "text", equals: "Ready" } },
    ] });
    const escaped = await challengeProject(weak, good, bad, join(dir, "weak"));
    expect(escaped).toMatchObject({ status: "escaped", detectedBy: [] });
    expect(escaped.criteriaDigest).not.toBe(result.criteriaDigest);
    expect([manifest(good), manifest(bad)]).toEqual(sources);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a failing reference, a missing selector and a crashed page cannot prove detection", async () => {
  const { dir, good, bad, create } = fixtures();
  try {
    const flipped = await challengeProject(strict, bad, good, join(dir, "reversed"));
    expect(flipped).toMatchObject({ status: "baseline-failed", detectedBy: [], rejected: { status: "skipped" } });
    expect(existsSync(join(dir, "reversed", "rejected"))).toBe(false);
    for (const [label, code] of Object.entries({
      missing: 'document.querySelector("output").remove();', threw: 'throw new Error("Startup failed");',
    })) {
      const result = await challengeProject(strict, good, create(label, code), join(dir, label + "-evidence"));
      expect(result).toMatchObject({ status: "inconclusive", detectedBy: [],
        rejected: { results: [{ outcome: "violated", conclusive: false }] } });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a measured text mismatch during a wait identifies the locked criterion and its category", async () => {
  const { dir, good, bad } = fixtures();
  try {
    const ready: WebCheck = { ...saved, id: "ready", expectation: "Show the ready label.", actions: [],
      assertion: { selector: "b", property: "text", equals: "Ready" } };
    const typed: WebCheck = { ...saved, id: "typed", expectation: "Show the supplied name in the input.",
      actions: saved.actions.slice(0, 1), assertion: { selector: "input", property: "value", equals: "June" } };
    const waited: WebCheck = { ...saved, actions: [...saved.actions,
      { action: "waitForText", selector: "output", value: "June" }], assertion: ready.assertion };
    const locked = projectPlan("names", strict.inputDigest, { ...spec, checks: [typed, ready, waited] },
      { maxCalls: 3, includesPlanning: true },
      { stage: "locked", entries: [{ path: "index.html", kind: "web" }], imports: [], external: [], scripts: [],
        omitted: 0, warnings: [], primaryCount: 1, assumptions: [], risks: ["Reload can erase data."],
        categories: ["target", "control", "persistence"] });
    const output = join(dir, "wait");
    const result = await challengeProject(locked, good, bad, output);
    expect(result).toMatchObject({ status: "detected", detectedBy: [{ criterionId: "saved", category: "persistence" }] });
    const { reading } = JSON.parse(readFileSync(join(output, "rejected/saved.json"), "utf8"));
    expect(reading).toMatchObject({ acknowledgement: "Empty", failure: "action", actual: null });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a time limit or a source edit during measurement cannot produce a positive diagnosis", async () => {
  const { dir, good, bad } = fixtures();
  try {
    const limited = { ...strict, budget: { ...strict.budget, totalMs: 2, reserveMs: 1 } };
    const expired = await challengeProject(limited, good, bad, join(dir, "expired"));
    expect(expired).toMatchObject({ status: "inconclusive", reference: { reason: "timeout" },
      rejected: { status: "skipped" }, detectedBy: [] });
    const evidence = join(dir, "changed");
    const running = challengeProject(strict, good, bad, evidence);
    writeFileSync(join(bad, "src/note.js"), "// changed after snapshot");
    await expect(running).rejects.toThrow(/source changed/);
    expect(existsSync(join(evidence, "challenge.json"))).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("challenge rejects drafts, aliases, identical selected sources, links, and overlapping output before execution", async () => {
  const { dir, good, bad } = fixtures();
  try {
    const output = join(dir, "report");
    const draft = projectPlan("names", strict.inputDigest, spec, { maxCalls: 3, includesPlanning: true },
      { stage: "drafted", entries: [{ path: "index.html", kind: "web" }], imports: [], external: [], scripts: [],
        omitted: 0, warnings: [], primaryCount: 1, assumptions: [], risks: [], categories: ["target"] });
    await expect(challengeProject(draft, good, bad, output)).rejects.toThrow(/frozen/);
    await expect(challengeProject(strict, good, good, output)).rejects.toThrow(/distinct/);
    await expect(challengeProject(strict, good, bad, dir)).rejects.toThrow(/fresh/);
    const alias = join(dir, "alias");
    symlinkSync(good, alias);
    await expect(challengeProject(strict, good, bad, join(alias, "out"))).rejects.toThrow(/fresh/);
    writeFileSync(join(bad, "ignored.txt"), "Unselected changes do not count.");
    writeFileSync(join(bad, "src/note.js"), readFileSync(join(good, "src/note.js")));
    await expect(challengeProject(strict, good, bad, output)).rejects.toThrow(/identical/);
    rmSync(join(bad, "src/note.js"));
    symlinkSync(join(good, "src/note.js"), join(bad, "src/note.js"));
    await expect(challengeProject(strict, good, bad, output)).rejects.toThrow(/links/);
    expect(existsSync(output)).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a missing only-child match needs the original visible text and multiple visible siblings", async () => {
  const { dir, create } = fixtures();
  try {
    const list: WebCheck = { ...saved, actions: [],
      assertion: { selector: "ul li:only-child.selected span", property: "text", equals: "West" } };
    const plan = projectPlan("list", strict.inputDigest, { ...spec, checks: [list] });
    const render = (name: string, content: string) =>
      create(name, 'document.body.innerHTML = ' + JSON.stringify("<ul>" + content + "</ul>"));
    const row = '<li class="selected"><span>West</span></li>';
    const other = "<li><span>East</span></li>";
    const good = render("single", row);
    for (const [id, content] of [
      ["extra", row + other], ["hidden", row + other.replace("<li>", "<li hidden>")],
      ["unrelated", other + other], ["ambiguous", row + row],
    ] as const) {
      const output = join(dir, id + "-report");
      const result = await challengeProject(plan, good, render(id, content), output);
      expect(result.status).toBe(id === "extra" ? "detected" : "inconclusive");
      const proof = JSON.parse(readFileSync(join(output, "rejected/saved.json"), "utf8")).reading;
      expect(proof.actual).toBeNull();
      expect(proof.visiblePeers).toEqual(id === "extra" ? { matchingText: "West", count: 2 } : undefined);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
