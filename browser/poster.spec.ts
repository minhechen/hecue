import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { observePoster, servePoster } from "../tools/web/poster.ts";
import { launchObserver, observerContext } from "../tools/web/context.ts";

const source = await readFile(new URL("../examples/web/poster/index.html", import.meta.url), "utf8");
const fixed = source.replace('const downloadVariant = "preview";', 'const downloadVariant = "original";');
const faults = [
  {
    name: "C03 wrong project",
    html: fixed.replace(' + selected.dataset.asset + ', ' + "winter/ochre" + '),
    criterion: "F1", reason: /winter\/ochre/,
  },
  {
    name: "C04 same-name preview",
    html: source, criterion: "F1", reason: /320x480, digest/,
  },
  {
    name: "C05 unreachable action at narrow width",
    html: fixed.replace("@media (max-width: 720px) {", "$& #save { display: none }"),
    criterion: "F1", reason: /Download original unreachable at 390px/,
  },
  {
    name: "C06 false success message",
    html: fixed.replace("Download failed. Try again.", "Download started."),
    criterion: "F2", reason: /Expected a visible failure, observed Download started/,
  },
  {
    name: "C07 duplicate files on retry",
    html: fixed.replace("download(file);", 'download(file); if (save.textContent === "Retry") download(file);'),
    criterion: "F2", reason: /Expected one download, observed 2/,
  },
] as const;

async function fixture(root: string, html: string) {
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "index.html"), html);
  return createHash("sha256").update(html).digest("hex");
}

test("an original and a retry each save exactly one verified file at both widths", async ({ browser }, info) => {
  const root = info.outputPath("copy");
  const id = await fixture(root, fixed);
  const output = info.outputPath("evidence");
  const results = await observePoster(browser, root, output, id);
  expect(results.map(r => [r.criterionId, r.outcome])).toEqual([["F1", "met"], ["F2", "met"]]);
  for (const result of results) {
    for (const file of result.files) expect((await stat(join(output, file))).size).toBeGreaterThan(0);
    const records = result.files.filter(f => f.endsWith("record.json"));
    expect(records).toHaveLength(2);
    for (const [i, file] of records.entries()) {
      const record = JSON.parse(await readFile(join(output, file), "utf8"));
      expect(record.buildId).toBe(id);
      expect(record.viewport.width).toBe([1440, 390][i]);
      expect(record.saved).toMatchObject([{ sha256: record.manifest.sha256, width: 1600, height: 2400 }]);
      expect(record.requests).toHaveLength(result.criterionId === "F1" ? 1 : 2);
    }
  }
});

for (const fault of faults) {
  test(fault.name, async ({ browser }, info) => {
    const root = info.outputPath("copy");
    const id = await fixture(root, fault.html);
    if (fault.name.startsWith("C05")) {
      // This check stays green even though a narrow-screen visitor cannot use the button.
      const context = await browser.newContext();
      try {
        await servePoster(context, Buffer.from(fault.html), false);
        const response = await (await context.newPage()).goto("https://archive.invalid/download/summer/blue/original");
        expect(response?.status()).toBe(200);
      } finally {
        await context.close();
      }
    }
    const results = await observePoster(browser, root, info.outputPath("evidence"), id);
    const result = results.find(r => r.criterionId === fault.criterion);
    expect(result?.outcome).toBe("violated");
    expect(result?.detail).toMatch(fault.reason);
    expect(result?.files.filter(p => p.endsWith("trace.zip"))).toHaveLength(2);
    if (fault.name.startsWith("C07")) {
      expect(result?.files.filter(p => p.endsWith("saved-2.svg"))).toHaveLength(2);
    }
  });
}

test("a stale build ID cannot supply evidence", async ({ browser }, info) => {
  const root = info.outputPath("copy");
  const stale = await fixture(root, source);
  await fixture(root, fixed);
  await expect(observePoster(browser, root, info.outputPath("evidence"), stale)).rejects.toThrow(/build mismatch/);
});

test("the standalone offline observer serves only exact GET routes without device access or popups", async () => {
  const browser = await launchObserver();
  try {
    const context = await observerContext(browser, { width: 390, height: 844 }, true);
    let rejected = 0;
    const requests = await servePoster(context, Buffer.from(fixed), false, () => { rejected++; });
    const page = await context.newPage();
    await page.goto("https://archive.invalid");
    const controls = await page.evaluate(async () => ({
      online: navigator.onLine,
      geolocation: (await navigator.permissions.query({ name: "geolocation" })).state,
      popup: Boolean(window.open("about:blank")),
    }));
    expect(controls).toEqual({ online: false, geolocation: "denied", popup: false });
    expect(context.pages()).toHaveLength(1);
    expect(context.serviceWorkers()).toHaveLength(0);
    const responses = await page.evaluate(async () => {
      const path = "/download/summer/blue/original";
      const status = async (url: string, method = "GET") =>
        fetch(url, { method }).then(response => response.status).catch(() => 0);
      return [await status(path, "POST"), await status(path + "?other=1"), await status(path)];
    });
    expect(responses).toEqual([0, 0, 200]);
    expect(requests).toHaveLength(1);
    expect(rejected).toBe(2);
    await context.close();
    expect(browser.contexts()).toHaveLength(0);
  } finally {
    await browser.close();
  }
});
