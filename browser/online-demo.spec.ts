import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { servePoster } from "../tools/web/poster.ts";

const demo = new URL("../docs/demo/index.html?lang=en", import.meta.url).href;
const original = "summer/blue/original";
const cases = [
  { scenario: "preview", asset: "summer/blue/preview", first: "fail", width: 1440 },
  { scenario: "winter", asset: "winter/ochre/original", first: "fail", width: 390 },
  { scenario: "duplicate", asset: original, first: "pass", width: 320 },
];
test.use({ offline: true, contextOptions: { reducedMotion: "reduce" } });

// Compare against the CLI fixture, independently of the browser demo's generator.
const posters = new Map<string, Buffer>();
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ offline: true });
  try {
    await servePoster(context, Buffer.from("<main></main>"), false);
    const page = await context.newPage();
    for (const { asset } of cases) {
      const response = await page.goto("https://archive.invalid/download/" + asset);
      if (!response?.ok()) throw new Error("Missing poster fixture " + asset);
      posters.set(asset, await response.body());
    }
  } finally {
    await context.close();
  }
});

async function checkDownload(page: Page, asset: string) {
  const incoming = page.waitForEvent("download");
  await page.locator("#download").click();
  const download = await incoming;
  expect(download.suggestedFilename()).toBe("poster.svg");
  const bytes = await readFile(await download.path());
  expect(bytes).toEqual(posters.get(asset));
  return createHash("sha256").update(bytes).digest("hex");
}

async function openDemo(page: Page, width: number) {
  const requests: string[] = [];
  page.on("request", request => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await page.setViewportSize({ width, height: 844 });
  await page.goto(demo);
  const menu = page.locator("#scenario");
  await expect(menu).toHaveValue("settings");
  return {
    menu, requests,
    firstCheck: page.locator('#checks button[data-check="0"]'),
    secondCheck: page.locator('#checks button[data-check="1"]'),
    evidence: page.locator("dialog#evidence"),
    fits: () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  };
}

test("a successful save can lose the selected preference until the request is repaired", async ({ page }) => {
  const { firstCheck, secondCheck, evidence, fits, requests } = await openDemo(page, 390);
  const daily = page.locator('#prefs input[value="daily"]');
  const weekly = page.locator('#prefs input[value="weekly"]');
  async function saveAndReload() {
    await daily.check();
    await page.locator("#savePref").click();
    await expect(daily).toBeChecked();
    await page.locator("#reloadPref").click();
  }

  await expect(weekly).toBeChecked();
  await expect(firstCheck).toHaveAttribute("data-status", "idle");
  await expect(secondCheck).toHaveAttribute("data-status", "idle");
  await saveAndReload();
  await expect(weekly).toBeChecked();
  await page.locator("#run").click();
  await expect(firstCheck).toHaveAttribute("data-status", "fail");
  await expect(secondCheck).toHaveAttribute("data-status", "pass");
  await firstCheck.click();
  await expect(evidence).toBeVisible();
  await expect(evidence).toContainText("daily");
  await expect(evidence).toContainText("weekly");
  expect(await fits()).toBe(true);
  await page.keyboard.press("Escape");
  await secondCheck.click();
  await expect(evidence).toContainText("503");
  await page.keyboard.press("Escape");
  await page.locator("#diff").click();
  await expect(evidence).toContainText("digest: saved");
  await expect(evidence).toContainText("digest: selected");
  await page.keyboard.press("Escape");

  await page.locator("#run").click();
  await expect(firstCheck).toHaveAttribute("data-status", "pass");
  await expect(secondCheck).toHaveAttribute("data-status", "pass");
  await saveAndReload();
  await expect(daily).toBeChecked();
  expect(await fits()).toBe(true);
  expect(requests).toEqual([]);
});

for (const { scenario, asset, first, width } of cases) {
  test(`offline demo detects ${scenario} and retests the same download after repair`, async ({ page }) => {
    const { menu, firstCheck: direct, secondCheck: retry, evidence, fits, requests } = await openDemo(page, width);
    await menu.selectOption(scenario);
    await expect(direct).toHaveAttribute("data-status", "idle");
    await expect(retry).toHaveAttribute("data-status", "idle");
    await expect(page.locator("#second")).toBeHidden();
    expect(await fits()).toBe(true);

    for (const fixed of [false, true]) {
      await page.locator("#run").click();
      await expect(direct).toHaveAttribute("data-status", fixed ? "pass" : first);
      await expect(retry).toHaveAttribute("data-status", fixed ? "pass" : "fail");
      await expect(page.locator("#second")).toBeVisible({ visible: !fixed && scenario === "duplicate" });
      await expect(page.locator("#print")).toHaveAttribute("alt", !fixed && scenario === "winter" ? /Winter/ : /Summer/);
      const digest = await checkDownload(page, fixed ? original : asset);
      await retry.click();
      await expect(evidence).toBeVisible();
      await expect(evidence).toContainText(/503[\s\S]*200/);
      await expect(evidence).toContainText(!fixed && scenario === "preview" ? /320\s*×\s*480/ : /1600\s*×\s*2400/);
      await expect(evidence).toContainText(digest.slice(0, 8));
      expect(await fits()).toBe(true);
      await page.keyboard.press("Escape");
      await expect(evidence).toBeHidden();
    }

    await page.locator("#lang").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(retry).toHaveAttribute("data-status", "pass");
    expect(await fits()).toBe(true);
    await page.locator("#reset").click();
    await expect(direct).toHaveAttribute("data-status", "idle");
    await expect(retry).toHaveAttribute("data-status", "idle");
    expect(requests).toEqual([]);
  });
}
