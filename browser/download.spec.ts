import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { WebCheck } from "@hecue/contracts";
import { launchObserver } from "../tools/web/context.ts";
import { observeWeb, judgeWeb } from "../tools/project/browser.ts";
import { sha } from "../tools/runtime/evidence.ts";

const entry = "index.html";
const name = "report.csv";
const content = "Name,Value\nA,3\nB,5\n";
const click = { action: "click", selector: "#save" } as const;
const basic: WebCheck = {
  kind: "web", id: "file", expectation: "Receive both rows.", entry, width: 390, height: 844,
  actions: [click], assertion: { selector: "#result", property: "text", equals: "Downloaded" },
  download: { name, content },
};
const prefix = '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<button id="save" style="width:180px;height:64px">Export</button><p id="result">Ready</p>';

test("a success notice cannot replace the one matching saved file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hecue-exports-"));
  const browser = await launchObserver();
  try {
    for (const [kind, payload] of [["full", content], ["wrong", content.replace("5", "6")],
      ["truncated", content.slice(0, -4)], ["duplicate", content], ["missing", content], ["empty", ""],
      ["wrong-name", content]] as const) {
      const html = prefix + '<script>save.onclick=()=>{const a=document.createElement("a");' +
        'a.download="' + (kind === "wrong-name" ? "other.csv" : name) + '";' +
        'a.href="data:text/csv;charset=utf-8,' + encodeURIComponent(payload) + '";' +
        (kind === "duplicate" ? "a.click(); a.click();" : kind === "missing" ? "" : "a.click();") +
        'result.textContent="Downloaded"}</script>';
      writeFileSync(join(dir, entry), html);
      const reading = await observeWeb(browser, basic, dir, [entry], undefined, AbortSignal.timeout(10_000));
      expect(reading.actual).toBe("Downloaded");
      expect(reading.download?.count).toBe(kind === "duplicate" ? 2 : kind === "missing" ? 0 : 1);
      expect(judgeWeb(basic, reading), kind).toBe(kind === "full");
      expect(judgeWeb({ ...basic, download: { name, bytes: Buffer.byteLength(content), sha256: sha(content) } },
        reading), kind).toBe(kind === "full");
    }
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reopen distinguishes durable storage from state that survives only a reload", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hecue-reopen-"));
  const browser = await launchObserver();
  try {
    for (const store of ["localStorage", "sessionStorage"]) {
      writeFileSync(join(dir, entry), prefix + '<script>const state=' + store + ';' +
        'if(state.saved)result.textContent="Saved"; save.onclick=()=>{state.saved="yes"}</script>');
      for (const action of ["reopen", "reload"] as const) {
        const check: WebCheck = { kind: "web", id: "persist", expectation: "State is retained.",
          width: 390, height: 844, entry, actions: [click, { action }],
          assertion: { selector: "#result", property: "text", equals: "Saved" } };
        const reading = await observeWeb(browser, check, dir, [entry], undefined, AbortSignal.timeout(10_000),
          undefined, undefined, "review");
        expect(judgeWeb(check, reading)).toBe(action === "reload" || store === "localStorage");
        expect(reading.completed).toBe(2);
        expect(reading.failure).toBeNull();
      }
    }
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("strict local delivery verifies the original, refused request and retry, including saved bytes", () => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), "hecue-web-retry-"));
  const home = join(dir, "tasks");
  const source = join(dir, "source");
  const good = join(dir, "good");
  const recipe = join(dir, "plan.json");
  const asset = "selected.csv";
  const retry = { ...basic, id: "retry", download: { name, source: asset, failFirst: true },
    actions: [click, { action: "waitForText", selector: "#result", value: "Try again" }, click] };
  const normal = { ...basic, download: { name, source: asset, failFirst: false } };
  const execute = (...args: string[]) => spawnSync(process.execPath, ["tools/cli.ts", ...args], {
    encoding: "utf8", timeout: 55_000, env: { ...process.env, HECUE_HOME: home },
  });
  function run(...args: string[]) {
    const result = execute(...args);
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  }
  try {
    for (const root of [source, good]) {
      mkdirSync(root);
      writeFileSync(join(root, asset), content);
      writeFileSync(join(root, entry), prefix + '<script>save.onclick=async()=>{' +
        'const response=await fetch("selected.csv");if(!response.ok){result.textContent="Try again";return}' +
        'const a=document.createElement("a");a.download="report.csv";const blob=await response.blob();' +
        'a.href=URL.createObjectURL(' + (root === good ? "blob" : "blob.slice(0,15)") + ');' +
        'a.click();result.textContent="Downloaded"}</script>');
    }
    writeFileSync(recipe, JSON.stringify({ projectId: "sheets", request: "Download every row and allow retry.",
      files: [entry, asset], writable: [entry], share: [], checks: [normal, retry] }));
    run("project", "trial", source, recipe, "--strict-review");
    run("approve", "trial");
    expect(run("dispatch", "trial", "--run").outcome.failed).toEqual(["file", "retry"]);
    const fixed = run("dispatch", "trial", "--run", "--proposal", good);
    expect(fixed.outcome).toMatchObject({ status: "passed", improved: ["file", "retry"] });
    const receipt = run("deliver", "trial", join(dir, "delivery"), "--approve");
    expect(receipt).toMatchObject({ status: "passed", releaseApproved: false, modelCalls: 0 });
    const build = run("inspect", "trial").builds.at(-1);
    const saved = join(receipt.bundle, build.attemptId, "evidence", "retry.download");
    expect(readFileSync(saved, "utf8")).toBe(content);
    const reading = JSON.parse(readFileSync(saved.replace(/\.download$/, ".json"), "utf8")).reading;
    expect(reading.download).toMatchObject({ count: 1, requests: 2, beforeRetry: 1, early: false,
      file: { name, bytes: 19, sha256: sha(content) } });
    writeFileSync(saved, content.slice(0, -4));
    expect(execute("verify", receipt.bundle).stderr).toMatch(/drift/);
    writeFileSync(join(good, asset), content.slice(0, -4));
    const challenge = execute("challenge", "trial", good, source, join(dir, "bad-reference"), "--approve");
    expect(challenge.status).toBe(1);
    expect(JSON.parse(challenge.stdout).status).toBe("inconclusive");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
