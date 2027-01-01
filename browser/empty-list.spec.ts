import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { parseProject, type WebCheck } from "@hecue/contracts";
import { judgeWeb, observeWeb } from "../tools/project/browser.ts";
import { launchObserver } from "../tools/web/context.ts";

let browser: Browser;
test.beforeAll(async () => { browser = await launchObserver(); });
test.afterAll(async () => { await browser?.close(); });

async function read(html: string, equals = "true", actions: WebCheck["actions"] = [],
                    property: "emptyList" | "listText" | "text" = "emptyList", width = 390) {
  const entry = "index.html";
  const check: WebCheck = {
    id: "history", kind: "web", entry, width, height: 844, actions,
    expectation: "History reflects the remaining records.",
    assertion: { selector: ".history", property, equals },
  };
  parseProject({ projectId: "history", request: check.expectation, files: [entry], writable: [entry],
    share: [], checks: [check] });
  const root = mkdtempSync(join(tmpdir(), "hecue-list-"));
  try {
    writeFileSync(join(root, entry), "<!doctype html>" + html);
    const reading = await observeWeb(browser, check, root, [entry], undefined, AbortSignal.timeout(10_000),
      undefined, undefined, "comparison");
    expect(reading).toMatchObject({ errors: 0, blockedRequests: 0 });
    return { ...reading, passed: judgeWeb(check, reading) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const unverified = { passed: false, failure: "assertion", actual: null };

async function expectUnverified(pages: string[], equals = "true") {
  // Each inconclusive observation waits for the full stability window.
  for (let start = 0; start < pages.length; start += 4) {
    const batch = pages.slice(start, start + 4);
    const results = await Promise.all(batch.map(html => read(html, equals)));
    results.forEach((result, index) => expect(result, batch[index]).toMatchObject(unverified));
  }
}

const history = `<h2>History</h2>
  <ul class="history"><li>Ticket <button>Delete</button></li></ul>
  <h2>Add another item</h2>
  <script>
    const remove = () => document.querySelector("li").remove();
    document.querySelector("button").onclick = () => { localStorage.removed = "yes"; remove(); };
    if (localStorage.removed) remove();
  </script>`;

test("deleting the last row proves structural emptiness even after reload at both widths", async () => {
  const remove = { action: "press", selector: "button", key: "Enter" } as const;
  for (const width of [390, 1280]) {
    expect(await read(history, "false", [], "emptyList", width)).toMatchObject({ passed: true, actual: "false" });
    expect(await read(history, "true", [remove], "emptyList", width)).toMatchObject({ passed: true, completed: 1 });
    expect(await read(history, "true", [remove, { action: "reload" }], "emptyList", width))
      .toMatchObject({ passed: true, completed: 2, actual: "true" });
  }
});

test("whitespace and comments are empty only for the structural list assertion", async () => {
  const html = '<ol class="history">  <!-- archived --> </ol>';
  expect(await read(html)).toMatchObject({ passed: true, actual: "true" });
  expect(await read(html, "", [], "text")).toMatchObject(unverified);
  await expect(read(html, "")).rejects.toThrow("Expected a boolean web result");
  expect(await read('<ul class="history" style="min-height:24px"></ul>')).toMatchObject({ passed: true });
});

test("live rows and nonblank list content contradict emptiness, including after transient removal", async () => {
  const results = await Promise.all([history, '<ol class="history">Pending</ol>',
    `<ul class="history"></ul><script>
      setTimeout(() => document.querySelector("ul").innerHTML = "<li>Back</li>", 80);
    </script>`].map(html => read(html)));
  for (const result of results) expect(result).toMatchObject({ passed: false, failure: null, actual: "false" });
});

test("missing, ambiguous, non-native and continually replaced lists cannot prove emptiness", async () => {
  await expectUnverified(["<main>History</main>", '<ul class="history"></ul><ol class="history"></ol>',
    '<div role="list" class="history" style="height:32px"></div>',
    `<ul class="history"></ul><script>
      setInterval(() => { const list = document.querySelector("ul"); list.replaceWith(list.cloneNode()); }, 50);
    </script>`]);
});

test("a suppressed or clipped list cannot prove emptiness", async () => {
  const ancestors = ["hidden", "inert", 'aria-hidden="true"', 'style="opacity:0"',
    'style="visibility:hidden"', 'style="content-visibility:hidden"', 'style="height:0;overflow:hidden"'];
  const styles = ["width:0;padding:0", "position:fixed;left:-110vw", "position:fixed;top:120vh",
    "display:none", "height:0;overflow:hidden", "opacity:0", "clip-path:inset(100%)"];
  await expectUnverified([
    ...ancestors.map(attributes => `<section ${attributes}><ul class="history"></ul></section>`),
    ...styles.map(style => `<ul class="history" style="${style}"></ul>`),
    '<ul class="history"></ul><div style="position:fixed;inset:0;background:white"></div>',
  ]);
});

test("hidden stale records cannot establish either an empty list or an observable row", async () => {
  for (const equals of ["true", "false"]) {
    const stale = ["<li hidden>Ticket</li>", "<li hidden></li>", "<span hidden>Pending</span>", '<li style="opacity:0">Stale</li>'];
    await expectUnverified(stale.map(row => `<ul class="history" style="min-height:24px">${row}</ul>`), equals);
  }
});

test("listText measures ordered record contents without relying on control labels or CSS line breaks", async () => {
  const rows = '<ul class="history"><li>  Entry   one <span>+7</span><button>x</button></li>' +
    '<li style="display:none">Excluded</li><li>Entry one <span>-3</span><button>Remove</button></li></ul>';
  const text = "Entry one +7\nEntry one -3";
  for (const width of [390, 1280]) {
    const page = "<style>li{display:flex;justify-content:space-between}button{opacity:0}</style>" + rows;
    expect(await read(page, text, [], "listText", width)).toMatchObject({ passed: true, actual: text });
    expect(await read(rows, text, [], "listText", width)).toMatchObject({ passed: true, actual: text });
  }
  const reversed = await read(rows, "Entry one -3\nEntry one +7", [], "listText");
  expect(reversed).toMatchObject({ passed: false, actual: text });
  await expect(read(rows, "", [], "listText")).rejects.toThrow(/nonempty/);
});

test("listText cannot certify invisible, ambiguous, visually reversed or missing rows", async () => {
  const rows = '<ol class="history"><li>First <span>2</span></li><li>Second</li></ol>';
  const cases = [rows.replace("<span>", '<span style="opacity:0">'),
    rows.replace("ol ", 'ol style="display:flex;flex-direction:column-reverse" '),
    rows.replace("First", "<button>First</button>"), rows.replace("First", "<ul><li>First</li></ul>"),
    rows.replace("First", '<span aria-hidden="true">First</span>'), rows.replace("ol ", 'ol style="opacity:0" ')];
  for (const page of cases) {
    const observed = await read(page, "First 2\nSecond", [], "listText");
    expect(observed.passed, page).toBe(false);
  }
});

test("a positioned button cannot cover the amount and still prove the list contents", async () => {
  const page = '<ul class="history"><li style="position:relative">Amount 42' +
    '<button style="position:absolute;inset:0;width:100%;height:100%;background:black">Delete</button></li></ul>';
  expect(await read(page, "Amount 42", [], "listText")).toMatchObject(unverified);
});
