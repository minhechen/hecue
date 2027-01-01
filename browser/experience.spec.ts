import { expect, test } from "@playwright/test";
import type { Browser, Page } from "playwright";
import { ExperienceLimitError, sampleExperience, validateFinding } from "../tools/project/experience.ts";
import { measureQuality } from "../tools/project/quality.ts";
import { launchObserver, observerContext } from "../tools/web/context.ts";

let browser: Browser;
test.beforeAll(async () => { browser = await launchObserver(); });
test.afterAll(async () => { await browser?.close(); });

async function inspect(html: string, width = 375, prepare?: (page: Page) => Promise<void>) {
  const context = await observerContext(browser, { width, height: 667 }, false);
  try {
    const page = await context.newPage();
    await page.setContent('<!doctype html><style>button { width:90px; height:44px }</style>' + html);
    await prepare?.(page);
    const result = await sampleExperience(page, 3);
    for (const issue of result) validateFinding(issue);
    expect(await sampleExperience(page, 3)).toEqual(result);
    return result;
  } finally { await context.close(); }
}

test("a scoped create heading conflicts with active update controls only", async () => {
  const page = `<section><h2>Enter a new record</h2><form><input value="Private text">
    <div style="display:flex;gap:8px"><button>Save changes</button><button>Cancel</button></div>
  </form></section>`;
  const findings = await inspect(page);
  expect(findings).toEqual([{ step: 3, code: "mode-conflict", target: expect.stringMatching(/^html >/), actual: 0, expected: 1 }]);
  const status = page.replace("Save changes", "Save")
    .replace("<button>Cancel</button>", '<span role="status">Editing record</span>');
  expect(await inspect(status)).toEqual(findings);
  expect(await inspect(status.replace('role="status"', 'role="status" hidden'))).toEqual([]);
  for (const alternative of [
    page.replace("Enter a new record", "Edit record"), page.replace("Save changes", "Create"),
    page.replace("Enter a new record", "Create or edit"), page.replace("<button>Cancel", "<button hidden>Cancel"),
    page.replace("<form>", "<section>Other section</section><form>"),
    page.replace('<input value="Private text">', '<input type="hidden">'),
  ]) expect(await inspect(alternative)).toEqual([]);
});

test("mobile target hints respect the threshold and skip inaccessible and hidden actions", async () => {
  const page = `<div style="display:flex;gap:7px">
    <button style="height:21px">Edit</button><button>Delete</button><button hidden>Cancel</button>
  </div>`;
  const result = await inspect(page, 320);
  expect(result.map(f => [f.code, f.actual, f.expected]).sort()).toEqual([
    ["button-size", 21, 44], ["button-spacing", 7, 8],
  ]);
  expect(await inspect(page, 1280)).toEqual([]);
  expect(await inspect(page.replace("7px", "8px").replace("21px", "44px"))).toEqual([]);
  expect(await inspect('<button hidden></button><button disabled></button><button style="opacity:0"></button>')).toEqual([]);
});

test("browser accessible names include labels, icon text alternatives and input defaults", async () => {
  const page = `<span id="private-id">Purchase</span><button aria-labelledby="private-id"></button>
    <button title="Done"></button><button><img alt="Send"></button><input type="submit">
    <button><svg></svg></button>`;
  const result = await inspect(page, 1280);
  expect(result.map(f => f.code)).toEqual(["button-unnamed"]);
  expect(JSON.stringify(result)).not.toMatch(/private|Purchase|Send|Done/);
});

test("page overflow, permanently clipped controls and covered buttons have distinct observations", async () => {
  const button = "<button>Save</button>";
  const clipping = '<div style="height:16px;overflow:hidden">' + button + "</div>";
  const cover = button + '<aside style="position:fixed;inset:0;background:white"></aside>';
  expect((await inspect(clipping)).map(f => [f.code, f.actual])).toEqual([["button-clipped", 28]]);
  expect((await inspect(cover)).map(f => f.code)).toEqual(["button-obscured"]);
  for (const width of [320, 1280]) {
    const overflow = await inspect('<main style="width:1600px">Content</main>', width);
    expect(overflow).toMatchObject([{ code: "page-overflow", actual: 1608 - width, target: "html" }]);
  }
  expect(await inspect(cover.replace("background:white", "pointer-events:none"))).toEqual([]);
  expect(await inspect('<div style="height:16px;overflow:auto"><p style="height:900px"></p>' + button + "</div>")).toEqual([]);
  expect(await inspect('<div style="height:900px"></div>' + button)).toEqual([]);
});

test("fixed actions and scroll locks are distinguished from a scrollable drawer", async () => {
  expect((await inspect('<button style="position:fixed;bottom:-25px">Buy</button>')).map(f => [f.code, f.actual]))
    .toEqual([["button-clipped", 25]]);
  const content = '<p style="height:800px"></p><button>Buy</button>';
  expect((await inspect('<style>html{overflow:hidden}</style>' + content)).map(f => [f.code, f.actual]))
    .toEqual([["button-clipped", 44]]);
  expect(await inspect('<aside style="position:fixed;inset:0;overflow:auto">' + content + '</aside>')).toEqual([]);
});

test("ordinary hover styling keeps permanent buttons in the sample", async () => {
  const page = `<style>
    @media (min-width: 700px) { button { opacity:0 } }
    button:hover { opacity:.9 }
  </style><button style="height:24px"></button>`;
  const issues = await inspect(page, 375, async p => {
    await p.locator("button").hover();
    await expect(p.locator("button")).toHaveCSS("opacity", "0.9");
  });
  expect(issues.map(f => f.code)).toEqual(["button-unnamed", "button-size"]);
});

test("controls revealed only by hovering a row do not count", async () => {
  const page = `<style>article button {display:none} article:hover button {display:block}</style>
    <article style="height:90px">View<button style="width:25px"></button></article>`;
  expect(await inspect(page, 375, async p => {
    await p.locator("article").hover();
    expect(await p.locator("button").isVisible()).toBe(true);
  })).toEqual([]);
  const wrapper = `<style>article span {opacity:0} article:hover span {opacity:1}</style>
    <article style="height:90px">View<span><button style="width:25px"></button></span></article>`;
  expect(await inspect(wrapper, 375, async p => {
    await p.locator("article").hover();
    await expect(p.locator("span")).toHaveCSS("opacity", "1");
  })).toEqual([]);
});

test("controls outside the active dialog do not count", async () => {
  expect(await inspect('<button></button><dialog><button>Dismiss</button></dialog>', 375, async p => {
    await p.locator("dialog").evaluate(el => (el as HTMLDialogElement).showModal());
  })).toEqual([]);
  expect(await inspect('<button></button><section role="dialog" aria-modal="true"><button>Dismiss</button></section>'))
    .toEqual([]);
});

test("the observer reports typed limits for excess buttons and deep targets", async () => {
  const buttons = (n: number) => "<button>Save</button>".repeat(n);
  const nested = (n: number) => "<div>".repeat(n) + "<button></button>" + "</div>".repeat(n);
  expect(await inspect(buttons(128), 1280)).toEqual([]);
  expect(await inspect(nested(62), 1280)).toMatchObject([{ code: "button-unnamed" }]);
  for (const [html, limit] of [[buttons(129), "128"], [nested(63), "64"]] as const) {
    const result = inspect(html, 1280);
    await expect(result).rejects.toThrow(ExperienceLimitError);
    await expect(result).rejects.toThrow(limit);
  }
});

test("offline review rejects malformed measurements, labels and claims without a violation", () => {
  const issue = { step: 0, code: "button-size", target: "html > :nth-child(2) > :nth-child(1)", actual: 43, expected: 44 };
  validateFinding(issue);
  for (const change of [
    { step: -1 }, { step: 25 }, { code: "unknown" }, { actual: 44 }, { actual: -1 }, { actual: NaN },
    { expected: 45 }, { target: "html" }, { target: "button#name" }, { extra: "label" },
    { code: "page-overflow", target: "html", actual: 1, expected: 0 },
    { code: "button-obscured", actual: 1, expected: 1 },
  ]) expect(() => validateFinding({ ...issue, ...change })).toThrow();
});

test("replay remeasures the recorded control even when another short button appears first", async ({}, info) => {
  const context = await observerContext(browser, { width: 390, height: 844 }, false);
  try {
    const page = await context.newPage();
    const check = { kind: "web", id: "form", entry: "index.html", width: 390, height: 844, expectation: "Ready",
      actions: [], assertion: { selector: "output", property: "text", equals: "Ready" } } as const;
    async function measure(height: number, target?: string) {
      await page.setContent('<!doctype html><style>button{display:block;margin:16px;width:100px}</style>' +
        '<section>' + (target ? '<button style="height:21px">Delete</button>' : "") + '</section>' +
        '<form><button style="height:' + height + 'px">Create</button></form><output>Ready</output>');
      const result = await measureQuality(check, async (_check, _shot, visit) => {
        await visit!(page, 0);
        return { completed: 0, blockedRequests: 0, errors: 0, failure: null, actual: "Ready" };
      }, info.outputPath("step.png"), new AbortController().signal, target ? [{ step: 0, code: "button-size", target }] : []);
      return result.findings[0]!;
    }
    const first = await measure(21);
    expect(first.actual).toBe(21);
    expect(await measure(21, first.target)).toEqual(first);
    expect(await measure(30, first.target)).toEqual({ ...first, actual: 30 });
    expect((await measure(44, first.target)).target).not.toBe(first.target);
  } finally {
    await context.close();
  }
});
