import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import type { WebCheck } from "@hecue/contracts";
import { observeWeb, type Journey } from "../tools/project/browser.ts";
import { launchObserver } from "../tools/web/context.ts";

let browser: Browser;
test.beforeAll(async () => { browser = await launchObserver(); });
test.afterAll(async () => { await browser?.close(); });

async function read(html: string, actions: WebCheck["actions"] = [], enabled = true) {
  const entry = "index.html";
  const check: WebCheck = {
    id: "filter", kind: "web", entry, width: 390, height: 844, actions,
    expectation: "The active filter is available to assistive technology.",
    assertion: { selector: "h1", property: "text", equals: "History" },
  };
  const root = mkdtempSync(join(tmpdir(), "hecue-pressed-"));
  const journey: Journey = { messages: [], tabs: [], ...(enabled ? { pressed: [] } : {}) };
  try {
    writeFileSync(join(root, entry), "<!doctype html><h1>History</h1><main>" + html + "</main>");
    const reading = await observeWeb(browser, check, root, [entry], undefined, AbortSignal.timeout(10_000),
      undefined, undefined, "review", journey);
    expect(reading).toMatchObject({ blockedRequests: 0, errors: 0 });
    return { journey, failure: reading.failure };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("computed accessible names and both pressed states follow the final filter after keyboard and reload", async () => {
  const page = `<button id="all" aria-label="All records" aria-pressed="true">A</button>
    <span id="caption">Spending   only</span>
    <button id="filter" aria-labelledby="caption" aria-pressed="false">−</button>
    <span role="button" tabindex="0" aria-pressed="false">Income</span>
    <script>
      const filter = document.querySelector("#filter");
      filter.onclick = () => {
        localStorage.selected = "spending";
        document.querySelector("#all").setAttribute("aria-pressed", "false");
        filter.setAttribute("aria-pressed", "true");
      };
      if (localStorage.selected) filter.click();
    </script>`;
  const result = await read(page, [
    { action: "pressButton", selector: "main", name: "Spending only", key: "Space" },
    { action: "reload" },
  ]);
  expect(result.failure).toBeNull();
  expect(result.journey.pressed).toEqual([
    { name: "All records", pressed: false },
    { name: "Spending only", pressed: true },
    { name: "Income", pressed: false },
  ]);
});

test("sampling precedes follow-up focus probes that can change the selection", async () => {
  const html = `<button id="open" aria-expanded="true" aria-controls="panel" aria-pressed="true">Show filters</button>
    <section id="panel"><button onfocus="document.querySelector('#open').setAttribute('aria-pressed','false')">Next</button></section>`;
  const { journey } = await read(html, [{ action: "press", selector: "#open", key: "Enter" }]);
  expect(journey.tabs).toEqual([{ name: "Next", inRegion: true, visible: true }]);
  expect(journey.pressed).toEqual([{ name: "Show filters", pressed: true }]);
});

test("the observer never infers pressed from a label, a class, a missing state or an invalid value", async () => {
  const { journey, failure } = await read(`
    <button class="active">Selected</button>
    <button aria-pressed="mixed">Mixed</button>
    <button aria-pressed="other">Invalid</button>
    <button aria-pressed="false" style="width:40px;height:32px"></button>
    <button aria-pressed="false">Duplicate</button><button aria-pressed="true">Duplicate</button>
    <button role="switch" aria-pressed="true" aria-checked="true">Switch</button>
    <button aria-pressed="true" aria-label="Filter &quot;all&quot;" aria-description="Private detail">All</button>
  `);
  expect(failure).toBeNull();
  expect(journey.pressed).toEqual([{ name: 'Filter "all"', pressed: true }]);
});

test("hidden, offscreen and covered controls, inputs and unsafe names stay out of shared evidence", async () => {
  const { journey, failure } = await read(`
    <input type="button" aria-pressed="true" value="private input">
    <input id="entry" value="private field">
    <button aria-pressed="true" aria-labelledby="entry">Linked field</button>
    <span id="metadata" hidden>internal label</span>
    <button aria-pressed="true" aria-labelledby="metadata">Hidden reference</button>
    <span role="button" aria-pressed="true">Amount <input value="12"></span>
    <button aria-pressed="true" hidden>Hidden</button>
    <button aria-pressed="true" aria-hidden="true">Excluded</button>
    <div inert><button aria-pressed="true">Inactive</button></div>
    <button aria-pressed="true" style="opacity:0">Transparent</button>
    <button aria-pressed="true" style="position:fixed;top:110vh">Offscreen</button>
    <button aria-pressed="true" style="position:fixed;bottom:0;left:0">Covered</button>
    <div style="position:fixed;bottom:0;left:0;right:0;height:40px;background:white"></div>
    <button aria-pressed="false" aria-label="${"x".repeat(97)}">Long</button>
    <button aria-pressed="true" aria-label="bad&#x202E;name">Unsafe</button>
    <button aria-pressed="false">Visible</button>
  `);
  expect(failure).toBeNull();
  expect(journey.pressed).toEqual([{ name: "Visible", pressed: false }]);
});

test("state collection is opt-in, bounded and unavailable after an incomplete journey", async () => {
  const controls = Array.from({ length: 10 }, (_, i) => `<button aria-pressed="${i === 0}">Page ${i}</button>`).join("");
  expect((await read(controls, [], false)).journey).toEqual({ messages: [], tabs: [] });
  expect((await read(controls)).journey.pressed).toEqual(
    Array.from({ length: 8 }, (_, i) => ({ name: "Page " + i, pressed: i === 0 })));
  const failed = await read(controls + "<button disabled>Save</button>", [
    { action: "pressButton", selector: "main", name: "Save", key: "Enter" },
  ]);
  expect(failed.failure).toBe("action");
  expect(failed.journey.pressed).toEqual([]);
});
