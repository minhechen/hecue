import { expect, test } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import type { WebCheck } from "@hecue/contracts";
import { launchObserver } from "../tools/web/context.ts";
import { judgeWeb, observeWeb } from "../tools/project/browser.ts";

const check: WebCheck = {
  kind: "web", id: "note", expectation: "The edited note survives a page reload.",
  width: 390, height: 800, entry: "pages/editor.html",
  actions: [
    { action: "fill", selector: "#note", value: "Leave at 7" },
    { action: "click", selector: "button" },
    { action: "reload" },
  ],
  assertion: { selector: "output", property: "text", equals: "Leave at 7" },
};
const files = [check.entry, "assets/note.js", "assets/style.css"];
let browser: Browser;
let work: string;
let screenshot: string;
test.beforeAll(async () => { browser = await launchObserver(); });
test.afterAll(async () => { await browser?.close(); });
test.beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "hecue-editor-"));
  screenshot = join(work, "observed.png");
  mkdirSync(join(work, "pages"));
  mkdirSync(join(work, "assets"));
  writeFileSync(join(work, check.entry), `<!doctype html>
    <link rel="stylesheet" href="../assets/style.css">
    <input id="note"><button>Save</button><output hidden></output>
    <script type="module" src="../assets/note.js"></script>`);
  writeFileSync(join(work, "assets/style.css"), "output[hidden] { display:block }");
  writeFileSync(join(work, "assets/note.js"), `
    const note = document.querySelector("input");
    note.value = localStorage.note || "Empty";
    document.querySelector("button").onclick = () => localStorage.note = note.value;
    setTimeout(() => document.querySelector("output").textContent = note.value, 125);
  `);
});
test.afterEach(() => { rmSync(work, { recursive: true, force: true }); });

async function observe(spec: WebCheck = check) {
  const result = await observeWeb(browser, spec, work, files, screenshot, new AbortController().signal);
  expect(readFileSync(screenshot).subarray(1, 4).toString()).toBe("PNG");
  return result;
}

test("relative modules, styles, delayed text, real edits and reloads in fresh contexts", async () => {
  const result = await observe();
  expect(result).toEqual({ completed: 3, blockedRequests: 0, errors: 0, failure: null, actual: "Leave at 7" });
  expect(judgeWeb(check, result)).toBe(true);
  expect(judgeWeb(check, { ...result, actual: "Leave at 8" })).toBe(false);
  const fresh: WebCheck = { ...check, actions: [], assertion: { selector: "#note", property: "value", equals: "Empty" } };
  expect(judgeWeb(fresh, await observe(fresh))).toBe(true);
});

test("invalid CSS stops the check before any product failure can be recorded", async () => {
  const invalidAction: WebCheck = { ...check, actions: [{ action: "click", selector: "button[" }] };
  await expect(observe(invalidAction)).rejects.toThrow(/Invalid CSS selector.*action 1/);
  const invalidAssertion: WebCheck = {
    ...check, actions: [{ action: "click", selector: "#absent" }],
    assertion: { ...check.assertion, selector: "output >> text=ready" },
  };
  await expect(observe(invalidAssertion)).rejects.toThrow(/Invalid CSS selector.*assertion/);
  expect(existsSync(screenshot)).toBe(false);
  expect(browser.contexts()).toHaveLength(0);
});

test("a missing action and an invisible result each retain a failed observation", async () => {
  const missing: WebCheck = { ...check, actions: [{ action: "click", selector: "#absent" }] };
  const failure = await observe(missing);
  expect(failure).toMatchObject({ failure: "action", completed: 0, actual: null });
  expect(judgeWeb(missing, failure)).toBe(false);
  writeFileSync(join(work, "assets/style.css"), "output[hidden] { display:block; opacity:0 }");
  const hidden = await observe();
  expect(hidden).toMatchObject({ failure: "assertion", completed: 3, actual: null });
  expect(judgeWeb(check, hidden)).toBe(false);
});

test("a matching label cannot override a request for a file outside the selected inputs", async () => {
  writeFileSync(join(work, "extra.txt"), "unused");
  writeFileSync(join(work, check.entry), '<output>Leave at 7</output><script>fetch("/extra.txt").catch(() => {})</script>');
  const spec = { ...check, actions: [] };
  const result = await observe(spec);
  expect(result).toMatchObject({ blockedRequests: 1, actual: "Leave at 7" });
  expect(judgeWeb(spec, result)).toBe(false);
});

test("an optimistic label that immediately reverts fails the outcome", async () => {
  writeFileSync(join(work, check.entry), `<output>Leave at 7</output>
    <script>setTimeout(() => document.querySelector('output').textContent = 'Discarded', 80)</script>`);
  const spec = { ...check, actions: [] };
  const result = await observe(spec);
  expect(result).toMatchObject({ actual: "Discarded", failure: null });
  expect(judgeWeb(spec, result)).toBe(false);
});

test("malformed, incomplete and self-rated readings cannot be accepted", async () => {
  const result = await observe();
  for (const change of [{ completed: 0 }, { errors: -1 }, { actual: null }, { failure: "action" }, { passed: true }]) {
    expect(() => judgeWeb(check, { ...result, ...change })).toThrow(/reading/);
  }
  await expect(observeWeb(browser, check, work, files, screenshot, AbortSignal.abort())).rejects.toThrow();
  expect(browser.contexts()).toHaveLength(0);
});

test("a matching label hidden behind a modal cannot satisfy a visible outcome", async () => {
  writeFileSync(join(work, check.entry), '<output>Leave at 7</output>'
    + '<aside style="position:fixed;inset:0;background:white;z-index:3">Save failed.</aside>');
  const spec = { ...check, actions: [] };
  const result = await observe(spec);
  expect(result).toMatchObject({ failure: "assertion", actual: null });
  expect(judgeWeb(spec, result)).toBe(false);
});
