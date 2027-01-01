import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import type { WebCheck } from "@hecue/contracts";
import { judgeWeb, observeWeb } from "../tools/project/browser.ts";
import { launchObserver } from "../tools/web/context.ts";

let browser: Browser;
test.beforeAll(async () => { browser = await launchObserver(); });
test.afterAll(async () => { await browser?.close(); });

// The center of the input is deliberately outside the label.
const page = `<!doctype html>
  <style>
    input, label { position:absolute; left:40px; top:60px; width:80px; height:48px; margin:0 }
    input { width:200px; opacity:0 }
    label { pointer-events:none }
  </style>
  <input id="all" type="checkbox">
  <label for="all">Select all</label>
  <output>Ready</output>
  <script>
    let clicks = 0;
    document.querySelector("input").onclick = e => {
      document.querySelector("output").textContent =
        [++clicks, e.isTrusted, e.clientX, e.clientY, e.target.checked].join(" ");
    };
  </script>`;

async function run(html: string, nativeLabels = true, action: "click" | "doubleClick" = "click") {
  const entry = "index.html";
  const check: WebCheck = {
    id: "selection", kind: "web", entry, width: 390, height: 844,
    expectation: "Select all items with one pointer click on the visible label.",
    actions: [{ action, selector: "label" }],
    assertion: { selector: "output", property: "text", equals: "1 true 80 84 true" },
  };
  const root = mkdtempSync(join(tmpdir(), "hecue-label-"));
  try {
    writeFileSync(join(root, entry), html);
    const reading = await observeWeb(browser, check, root, [entry], undefined, AbortSignal.timeout(8_000),
      undefined, undefined, "review", undefined, nativeLabels);
    expect(reading).toMatchObject({ errors: 0, blockedRequests: 0 });
    return { ...reading, passed: judgeWeb(check, reading) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const stopped = { passed: false, failure: "action", completed: 0, actual: null };
test("a rendered pointer-transparent label can expose its own native checkbox or radio", async () => {
  for (const input of ["checkbox", "radio"]) {
    expect(await run(page.replace("checkbox", input))).toMatchObject({ completed: 1, passed: true });
  }
  expect(await run(page, false)).toMatchObject(stopped);
  expect(await run(page, true, "doubleClick")).toMatchObject(stopped);
});

test("ordinary label handlers continue to receive a single trusted click", async () => {
  const direct = page.replace("pointer-events:none", "pointer-events:auto").replace('for="all"', "")
    .replace('querySelector("input")', 'querySelector("label")').replace("e.target.checked", "true");
  for (const enabled of [false, true]) {
    expect(await run(direct, enabled)).toMatchObject({ completed: 1, passed: true });
  }
});

test("an ambiguous, unassociated, blocked or stale label cannot activate a replacement control", async () => {
  for (const html of [
    page + '<label for="all">Another</label>',
    page.replace('for="all"', 'for="unknown"'),
    page.replace('id="all"', 'id="all" disabled'),
    page.replace("checkbox", "button"),
    page.replace("pointer-events:none", "pointer-events:none;opacity:0"),
    page + '<aside style="position:fixed;inset:0">Cover</aside>',
    page + '<input type="checkbox" id="other">',
    page + `<style>input,label { top:1500px }</style>
      <script>onscroll = () => {
        const el = document.querySelector('label');
        el.replaceWith(el.cloneNode(true));
      }</script>`,
  ]) {
    expect(await run(html), html).toMatchObject(stopped);
  }
});
