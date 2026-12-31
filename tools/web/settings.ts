import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { observerContext, serveExample } from "./context.ts";

const origin = "https://settings.invalid";
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

type Check = {
  criterionId: string;
  outcome: "met" | "violated";
  detail: string;
  files: string[];
};

// Playwright serves the synthetic site entirely in process. The build cannot read
// the observer's files. Account data lives outside the browser and survives a new context.
async function runCase(browser: Browser, html: Buffer, output: string, buildId: string,
                       refuse: boolean, withholdFreshRead: boolean): Promise<Check | undefined> {
  const id = refuse ? "S2" : "S1";
  const prefix = "settings-" + id;
  const directory = await mkdtemp(join(tmpdir(), "hecue-account-"));
  const account = join(directory, "avery");
  const control = join(directory, "control");
  const files: string[] = [];
  const reads = { initial: 0, refresh: 0, signin: 0 };
  let stage: keyof typeof reads = "initial";
  let blockedRequests = 0;
  const attempts: { account: string; value: unknown; status: number }[] = [];
  const filename = (suffix: string) => {
    const name = prefix + "-" + suffix;
    files.push(name);
    return join(output, name);
  };

  async function session<T>(label: string, use: (page: Page) => Promise<T>) {
    const context = await observerContext(browser, { width: 390, height: 844 }, false);
    try {
      await serveExample(context, origin, html, false, async (path, request) => {
        if (path !== "/digest/avery") return;
        if (request.method() === "GET") {
          const digest = await readFile(account, "utf8");
          reads[stage]++;
          return { json: { digest } };
        }
        if (request.method() !== "PUT" || stage !== "initial") return;
        let value: unknown;
        try {
          value = request.postDataJSON()?.digest;
        } catch {
          return;
        }
        const valid = value === "daily" || value === "weekly";
        const status = !valid ? 400 : refuse ? 503 : 200;
        attempts.push({ account: "avery", value: valid ? value : null, status });
        if (status === 200 && typeof value === "string") await writeFile(account, value);
        return { status, json: { ok: status === 200 } };
      }, () => { blockedRequests++; });
      await context.tracing.start({ screenshots: true, snapshots: true });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const response = await page.goto(origin);
        if (!response || digest(await response.body()) !== buildId) throw new Error("Unexpected settings build");
        await page.getByRole("button", { name: "Sign in as Avery" }).click();
        await page.getByRole("heading", { name: "Your reading digest" }).waitFor();
        return await use(page);
      } finally {
        await context.tracing.stop({ path: filename(label + ".zip") });
      }
    } finally {
      await context.close();
    }
  }

  async function selection(page: Page) {
    return page.locator("input[name=digest]:checked").inputValue();
  }
  try {
    await writeFile(account, "weekly");
    await writeFile(control, "weekly");
    const initial = await session("save", async page => {
      const before = await selection(page);
      await page.getByRole("radio", { name: /^Daily/ }).check();
      const selected = await selection(page);
      const start = performance.now();
      await page.getByRole("button", { name: "Save changes" }).click();
      await page.locator("[role=status]:not(:empty), [role=alert]:not(:empty)").first().waitFor();
      const elapsedMs = Math.round(performance.now() - start);
      const success = await page.getByRole("status").innerText();
      const error = await page.getByRole("alert").innerText();
      await page.screenshot({ path: filename("notice.png") });
      stage = "refresh";
      const response = await page.reload();
      if (!response || digest(await response.body()) !== buildId) throw new Error("Unexpected refreshed build");
      await page.getByRole("heading", { name: "Your reading digest" }).waitFor();
      return { before, selected, success, error, elapsedMs, refreshed: await selection(page) };
    });

    stage = "signin";
    const fresh = withholdFreshRead ? null : await session("signin", async page => {
      await page.screenshot({ path: filename("signin.png") });
      return selection(page);
    });
    const stored = await readFile(account, "utf8");
    const unchanged = await readFile(control, "utf8");
    const expected = refuse ? "weekly" : "daily";
    const notice = refuse
      ? initial.error === "Could not save changes. Try again." && !initial.success
      : initial.success === "Changes saved." && !initial.error;
    const missing = !reads.initial || !reads.refresh || (fresh !== null && !reads.signin);
    const ok = !missing && !blockedRequests && initial.before === "weekly" && initial.selected === "daily" && notice
      && attempts.length === 1 && attempts[0]?.account === "avery"
      && attempts[0]?.status === (refuse ? 503 : 200)
      && initial.refreshed === expected && (fresh === null || fresh === expected)
      && stored === expected && unchanged === "weekly";

    if (fresh === null && ok) return undefined;
    const record = {
      buildId, criterionId: id, synthetic: true, account: "avery", expected, propagationMs: 0,
      ...initial, fresh, stored, control: unchanged, reads, attempts, blockedRequests,
    };
    await writeFile(filename("record.json"), JSON.stringify(record, null, 2) + "\n");
    return {
      criterionId: id,
      outcome: ok ? "met" : "violated",
      detail: [initial.success || initial.error, "Expected " + expected + ".", "Refresh " + initial.refreshed,
        "fresh sign-in " + (fresh ?? "missing"), "stored " + stored, "control " + unchanged,
        "writes " + attempts.length, missing ? "missing account read" : "",
        blockedRequests ? "request outside the permitted routes" : ""].filter(Boolean).join(" "),
      files,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function observeSettings(browser: Browser, root: string, output: string, buildId: string,
                                      options: { withholdFreshRead?: boolean } = {}): Promise<Check[]> {
  const html = await readFile(join(root, "index.html"));
  if (digest(html) !== buildId) throw new Error("Settings build ID mismatch");
  await mkdir(output, { recursive: true });
  const saved = await runCase(browser, html, output, buildId, false, options.withholdFreshRead ?? false);
  const refused = await runCase(browser, html, output, buildId, true, false);
  return [saved, refused].filter((check): check is Check => check !== undefined);
}
