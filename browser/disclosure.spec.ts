import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { parseProject, type WebCheck } from "@hecue/contracts";
import { launchObserver } from "../tools/web/context.ts";
import { judgeWeb, observeWeb } from "../tools/project/browser.ts";

let browser: Browser;
test.beforeAll(async () => { browser = await launchObserver(); });
test.afterAll(async () => { await browser?.close(); });

async function read(html: string, property: "expanded" | "visible", equals: string, actions: WebCheck["actions"] = [], width = 390) {
  const entry = "index.html";
  const check: WebCheck = {
    id: "filters", kind: "web", entry, width, height: 844, actions,
    expectation: "The filters button and panel agree after reloading.",
    assertion: { selector: property === "expanded" ? "button" : "#panel", property, equals },
  };
  parseProject({ projectId: "filters", request: check.expectation, files: [entry], writable: [entry],
    share: [], checks: [check] });
  const root = mkdtempSync(join(tmpdir(), "hecue-disclosure-"));
  try {
    writeFileSync(join(root, entry), "<!doctype html>" + html);
    const reading = await observeWeb(browser, check, root, [entry], undefined, new AbortController().signal);
    expect(reading).toMatchObject({ errors: 0, blockedRequests: 0 });
    return { ...reading, passed: judgeWeb(check, reading) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const filters = `<main>
  <button aria-label="Filters" aria-controls="panel">+</button>
  <section id="panel" hidden>Price range</section>
</main><script>
  const button = document.querySelector("button");
  const panel = document.querySelector("#panel");
  function show(open) {
    button.setAttribute("aria-expanded", String(open));
    panel.hidden = !open;
  }
  show(localStorage.open === "true");
  button.onclick = () => { localStorage.open = String(panel.hidden); show(panel.hidden); };
</script>`;

for (const property of ["expanded", "visible"] as const) {
  test(`${property} follows opening by accessible name and closing by keyboard across reloads`, async () => {
    const open: WebCheck["actions"] = [
      { action: "clickButton", selector: "main", name: "Filters" }, { action: "reload" },
    ];
    const close: WebCheck["actions"] = [...open, { action: "press", selector: "button", key: "Space" }, { action: "reload" }];
    expect(await read(filters, property, "true", open)).toMatchObject({ passed: true, completed: 2, actual: "true" });
    expect(await read(filters, property, "false", close)).toMatchObject({ passed: true, completed: 4, actual: "false" });
    expect(await read(filters, property, "true")).toMatchObject({ passed: false, failure: null, actual: "false" });
    await expect(read(filters, property, "open")).rejects.toThrow("Expected a boolean web result");
  });
}

const unverified = { passed: false, failure: "assertion", actual: null };

test("named keyboard actions focus the exact button inside the requested container at each width", async () => {
  const html = `<style>
    @media (max-width: 600px) { .wide { display: none } }
    @media (min-width: 601px) { .narrow { display: none } }
  </style>
  <button>Filters</button>
  <main>
    <button>Filters and settings</button>
    <button class="narrow" aria-label="Filters">+</button>
    <button class="wide">Filters</button>
    <section id="panel" hidden>Price range</section>
  </main>
  <script>
    const button = document.querySelector(innerWidth <= 600 ? ".narrow" : ".wide");
    button.onkeydown = event => {
      if (event.isTrusted && document.activeElement === button && event.key === (innerWidth <= 600 ? "Enter" : " ")) {
        document.querySelector("#panel").hidden = false;
      }
    };
  </script>`;
  for (const [width, key] of [[390, "Enter"], [1280, "Space"]] as const) {
    const press = { action: "pressButton", selector: "main", name: "Filters", key } as const;
    expect(await read(html, "visible", "true", [press], width)).toMatchObject({ passed: true, completed: 1 });
  }
});

test("disabled and unfocusable named buttons cannot prove a keyboard action", async () => {
  const press = { action: "pressButton", selector: "main", name: "Filters", key: "Enter" } as const;
  for (const button of ['<button disabled>Filters</button>', '<span role="button">Filters</span>']) {
    const html = `<main>${button}<section id="panel">Price range</section></main>`;
    expect(await read(html, "visible", "true", [press])).toMatchObject({ passed: false, failure: "action", completed: 0 });
  }
});

test("a missing panel or a label alone cannot establish a collapsed state", async () => {
  expect(await read("<main>No filters</main>", "visible", "false")).toMatchObject(unverified);
  expect(await read('<button aria-label="Collapsed">false</button>', "expanded", "false")).toMatchObject(unverified);
  expect(await read('<button aria-expanded="false" aria-controls="panel">Filters</button>', "expanded", "false"))
    .toMatchObject(unverified);
});

test("expanded rejects both directions of disagreement with the controlled panel", async () => {
  for (const open of [true, false]) {
    const html = `<button aria-expanded="${open}" aria-controls="panel">Filters</button>
      <section id="panel" ${open ? "hidden" : ""}>Price range</section>`;
    expect(await read(html, "expanded", String(open))).toMatchObject(unverified);
  }
});

test("a panel collapsed to zero height cannot prove an expanded state", async () => {
  const html = `<button aria-expanded="true" aria-controls="panel">Filters</button>
    <section id="panel" style="height:0;overflow:hidden">Price range</section>`;
  expect(await read(html, "visible", "false")).toMatchObject({ passed: true, actual: "false" });
  expect(await read(html, "expanded", "true")).toMatchObject(unverified);
});

test("a transparent checkbox stays unverified with a bounded diagnostic after reload", async () => {
  const entry = "index.html";
  const check: WebCheck = {
    id: "selected", kind: "web", entry, width: 390, height: 844,
    actions: [{ action: "reload" }], expectation: "The checked state is observable.",
    assertion: { selector: "input", property: "checked", equals: "true" },
  };
  const root = mkdtempSync(join(tmpdir(), "hecue-observable-"));
  try {
    writeFileSync(join(root, entry), '<input type="checkbox" checked style="opacity:0"><label>Ready</label>');
    const reading = await observeWeb(browser, check, root, [entry], undefined, AbortSignal.timeout(8_000),
      undefined, undefined, "review", { messages: [], tabs: [] });
    expect(reading).toMatchObject({ failure: "assertion", actual: null, targetState: "transparent" });
    expect(judgeWeb(check, reading)).toBe(false);
    expect(() => judgeWeb(check, { ...reading, targetState: "PRIVATE_DATA" })).toThrow("Invalid failure diagnosis");
    expect(() => judgeWeb(check, { ...reading, failure: null, actual: "true" })).toThrow("Invalid failure diagnosis");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
