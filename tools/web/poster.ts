import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { errors } from "playwright";
import { observerContext, serveExample } from "./context.ts";
import type { Browser, BrowserContext, Download, Page } from "playwright";

const origin = "https://archive.invalid";
const originalPath = "/download/summer/blue/original";
const viewports = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// The verifier owns both editions of each work and the original manifest.
function poster(summer: boolean, original: boolean) {
  const ink = summer ? "#073085" : "#772819";
  const sky = summer ? "#80cff3" : "#f4b665";
  const size = original ? 1600 : 320;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size * 1.5}" viewBox="0 0 400 600">
    <rect width="400" height="600" fill="${sky}"/>
    <circle cx="245" cy="242" r="112" fill="#fff4c7"/>
    <path d="M0 242 Q80 200 160 270 T400 272 V600 H0Z" fill="${ink}"/>
    <path d="M0 312 Q80 250 180 334 T400 310 V420 Q280 460 180 390 T0 391Z" fill="${summer ? "#1388cf" : "#bd6036"}"/>
    <path d="M0 366 Q72 302 180 392 T400 366" stroke="#fff4c7" stroke-width="4" fill="none"/>
    <g font-family="Georgia,serif" font-size="62" letter-spacing="-3">
      <text x="24" y="76" fill="${ink}">${summer ? "Summer" : "Winter"}</text>
      <text x="24" y="555" fill="#fff4c7">Exhibition</text>
    </g>
  </svg>`);
}

const original = poster(true, true);
const manifest = {
  projectId: "summer", assetId: "blue",
  path: originalPath, name: "poster.svg", width: 1600, height: 2400, sha256: digest(original),
};

export async function servePoster(context: BrowserContext, html: Buffer, interrupt: boolean, blocked = () => {}) {
  const requests: { path: string; status: number }[] = [];
  await serveExample(context, origin, html, true, async (path, request) => {
    if (request.method() !== "GET") return;
    const asset = /^\/(catalog|download)\/(summer\/blue|winter\/ochre)\/(preview|original)$/.exec(path);
    if (!asset) return;
    if (asset[1] === "download") {
      const fail = interrupt && requests.length === 0;
      requests.push({ path, status: fail ? 503 : 200 });
      if (fail) return { status: 503 };
    }
    return {
      contentType: "image/svg+xml", body: poster(asset[2] === "summer/blue", asset[3] === "original"),
    };
  }, blocked);
  return requests;
}

async function dimensions(page: Page, bytes: Buffer) {
  return page.evaluate(async base64 => {
    const image = new Image();
    image.src = "data:image/svg+xml;base64," + base64;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  }, bytes.toString("base64"));
}

async function visit(
  browser: Browser, html: Buffer, output: string, buildId: string,
  viewport: { width: number; height: number }, recovery: boolean,
) {
  const criterionId = recovery ? "F2" : "F1";
  const dir = await mkdtemp(join(output, `poster-${criterionId}-${viewport.width}-`));
  const files: string[] = [];
  function artifact(name: string) {
    const path = join(dir, name);
    files.push(relative(output, path));
    return path;
  }
  const context = await observerContext(browser, viewport, true);
  try {
    let blockedRequests = 0;
    const requests = await servePoster(context, html, recovery, () => { blockedRequests++; });
    await context.tracing.start({ screenshots: true, snapshots: true });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const downloads: Download[] = [];
    page.on("download", file => downloads.push(file));
    const response = await page.goto(origin);
    if (!response || digest(await response.body()) !== buildId) throw new Error("Running build mismatch");

    const problems: string[] = [];
    const messages: string[] = [];
    const status = page.getByRole("status");
    const action = page.getByRole("button", { name: "Download original", exact: true });
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    let stage = "Open Summer Exhibition";
    try {
      await page.getByRole("button", { name: /Summer Exhibition/ }).click({ timeout: 1500 });
      stage = "Download original";
      if (recovery) {
        await action.click({ timeout: 1500 });
        stage = "Show the failed request";
        await status.filter({ hasText: /failed|started/i }).waitFor({ timeout: 1500 });
        const message = await status.innerText();
        messages.push(message);
        await page.screenshot({ path: artifact("failure.png"), fullPage: true });
        if (!/failed/i.test(message) || /started|success/i.test(message)) {
          problems.push("Expected a visible failure, observed " + message);
        }
        if (downloads.length || requests.length !== 1 || requests[0]?.status !== 503) {
          problems.push("Unexpected download or request before retry");
        }
        stage = "Retry";
      }
      const incoming = page.waitForEvent("download", { timeout: 2500 }).catch(error => error);
      await (recovery ? retry : action).click({ timeout: 1500 });
      stage = "Save file";
      const first = await incoming;
      if (first instanceof Error) throw first;
      messages.push(await status.innerText());
    } catch (error) {
      if (!(error instanceof errors.TimeoutError)) throw error;
      problems.push(`${stage} unreachable at ${viewport.width}px`);
    }

    await page.screenshot({ path: artifact("result.png"), fullPage: true });
    // Sample a short interval after the first save for duplicate download events.
    await new Promise(resolve => setTimeout(resolve, 200));
    const saved = [];
    const decoder = await context.newPage();
    for (const [index, download] of downloads.entries()) {
      const dest = artifact(`saved-${index + 1}.svg`);
      await download.saveAs(dest);
      const bytes = await readFile(dest);
      const sha256 = digest(bytes);
      const name = download.suggestedFilename();
      const { width, height } = await dimensions(decoder, bytes);
      saved.push({ name, sha256, width, height, byteCount: bytes.length });
      if (name !== manifest.name) problems.push("Unexpected filename " + name);
      if (sha256 !== manifest.sha256 || !bytes.equals(original)
        || width !== manifest.width || height !== manifest.height) {
        problems.push(`${name} is ${width}x${height}, digest ${sha256}. Expected ${manifest.width}x${manifest.height}, digest ${manifest.sha256}`);
      }
    }
    if (saved.length !== 1) problems.push(`Expected one download, observed ${saved.length}`);
    if (requests.length !== (recovery ? 2 : 1)) problems.push(`Observed ${requests.length} requests`);
    for (const request of requests) {
      if (request.path !== originalPath) problems.push("Unexpected asset " + request.path);
    }

    await context.tracing.stop({ path: artifact("trace.zip") });
    if (blockedRequests) problems.push("Request outside the permitted routes");
    const record = {
      buildId, criterionId, viewport, blockedRequests, browser: browser.version(), manifest, requests, messages, saved, problems,
    };
    await writeFile(artifact("record.json"), JSON.stringify(record, null, 2));
    return { files, problems };
  } finally {
    await context.close();
  }
}

export async function observePoster(browser: Browser, root: string, output: string, buildId: string) {
  const html = await readFile(join(root, "index.html"));
  if (digest(html) !== buildId) throw new Error("Poster build mismatch");
  await mkdir(output, { recursive: true });
  const findings = [];
  for (const recovery of [false, true]) {
    const problems: string[] = [];
    const files: string[] = [];
    for (const viewport of viewports) {
      const observation = await visit(browser, html, output, buildId, viewport, recovery);
      files.push(...observation.files);
      for (const reason of observation.problems) problems.push(`${viewport.width}px ${reason}`);
    }
    findings.push({
      criterionId: recovery ? "F2" : "F1",
      outcome: problems.length ? "violated" as const : "met" as const,
      detail: problems.join(". ") || `One verified original at both widths${recovery ? " after a failed request and one retry" : ""}.`,
      files,
    });
  }
  return findings;
}
