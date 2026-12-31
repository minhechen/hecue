import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser, Page } from "playwright";
import type { WebCheck } from "@hecue/contracts";
import { observerContext } from "../web/context.ts";

const origin = "https://project.invalid";
const maxReading = 65_536;
const media: Record<string, string> = {
  ".html": "text/html", ".htm": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".mjs": "text/javascript", ".json": "application/json", ".txt": "text/plain", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".gif": "image/gif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
};
const headers = {
  "content-security-policy": "default-src 'none'; connect-src 'self'; img-src 'self' data:; font-src 'self'; "
    + "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; base-uri 'none'; "
    + "frame-ancestors 'none'; form-action 'none'; sandbox allow-scripts allow-same-origin allow-forms",
  "permissions-policy": "geolocation=(), camera=(), microphone=(), clipboard-read=(), clipboard-write=(), "
    + "display-capture=(), payment=(), usb=(), serial=(), hid=()",
  "x-content-type-options": "nosniff",
  "x-dns-prefetch-control": "off",
};

export type WebReading = {
  completed: number;
  blockedRequests: number;
  errors: number;
  failure: "entry" | "action" | "assertion" | null;
  actual: string | null;
};

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function judgeWeb(check: WebCheck, reading: unknown): boolean {
  if (!reading || typeof reading !== "object" || Array.isArray(reading)
      || Object.keys(reading).sort().join() !== "actual,blockedRequests,completed,errors,failure") {
    throw new Error("Invalid web reading");
  }
  const { completed, blockedRequests, errors, failure, actual } = reading as WebReading;
  const steps = check.actions.length;
  if (!count(completed) || completed > steps || !count(blockedRequests) || !count(errors)
      || ![null, "entry", "action", "assertion"].includes(failure)
      || (failure === "entry" ? completed !== 0 : failure === "action" ? completed >= steps : completed !== steps)
      || (failure === null ? typeof actual !== "string" || actual.length > maxReading : actual !== null)) {
    throw new Error("Invalid web reading");
  }
  return !failure && !blockedRequests && !errors && actual === check.assertion.equals;
}

// Resolve only operator-selected files before the browser starts. No request ever becomes a filesystem path.
function loadFiles(work: string, files: readonly string[]) {
  const root = realpathSync(work);
  return new Map(files.map(file => {
    if (file.split(/[\\/]/).some(part => part.startsWith(".") || !part)) {
      throw new Error("Invalid web resource");
    }
    const path = join(root, file);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || relative(root, realpathSync(path)).split(sep).join("/") !== file) {
      throw new Error("Invalid web resource");
    }
    const type = media[extname(file).toLowerCase()] ?? "application/octet-stream";
    const contentType = type.startsWith("text/") ? type + "; charset=utf-8" : type;
    return ["/" + file, { body: readFileSync(path), contentType, headers }];
  }));
}

// Validate the operator's CSS on about:blank, before loading project scripts or
// recording failures. An empty match is valid and will be tested on the site.
async function validateSelectors(page: Page, check: WebCheck) {
  const selectors = check.actions.flatMap((step, index) => step.action === "reload" ? []
    : [{ selector: step.selector, location: "action " + (index + 1) }]);
  selectors.push({ selector: check.assertion.selector, location: "assertion" });
  const invalid = await page.evaluate(items => {
    for (const { selector, location } of items) {
      try { document.querySelector(selector); }
      catch (error) {
        if (error instanceof DOMException && error.name === "SyntaxError") return location;
        throw error;
      }
    }
    return null;
  }, selectors);
  if (invalid) throw new TypeError("Invalid CSS selector in web check " + check.id + " " + invalid);
  // The locator engine must also accept the selector before a missing control can count as a defect.
  for (const { selector } of selectors) await page.locator("css=" + selector).count();
}

type InkProbe = { path: string; clip: { x: number; y: number; width: number; height: number } };

// A transparent layout layer can receive pointer events over fully legible text.
// In that ambiguous case, compare stable pixels with and without the text paint.
// Only an observer-generated DOM path enters the temporary screenshot style.
async function painted(page: Page, probes: InkProbe[], signal: AbortSignal) {
  for (const { path, clip } of probes) {
    signal.throwIfAborted();
    const options = { clip, timeout: 1500, type: "png" as const };
    const original = await page.screenshot(options);
    const withoutText = await page.screenshot({ ...options,
      style: path + " { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }" });
    if (original.equals(withoutText) || !original.equals(await page.screenshot(options))) return false;
  }
  return true;
}

async function readTarget(page: Page, assertion: WebCheck["assertion"], signal: AbortSignal) {
  const target = page.locator("css=" + assertion.selector);
  const deadline = performance.now() + 2_000;
  // Require consecutive visible samples so a brief optimistic message is insufficient.
  // The page never receives the expected value.
  let matches = 0;
  for (;;) {
    signal.throwIfAborted();
    await target.waitFor({ state: "visible" });
    const sample = await target.evaluate((element, property) => {
      // Follow the reader's vertical scroll path. scrollIntoView can also reveal
      // clipped content inside overflow:hidden, which a reader cannot scroll to.
      if (property !== "fits" && property !== "touchTargets") {
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const root = parent === document.scrollingElement;
          const overflow = getComputedStyle(parent).overflowY;
          if (!(root && overflow === "visible") && !["scroll", "auto"].includes(overflow)) continue;
          const box = element.getBoundingClientRect();
          const top = root ? 0 : parent.getBoundingClientRect().top + parent.clientTop;
          const height = root ? innerHeight : parent.clientHeight;
          if (box.height <= height && (box.top < top || box.bottom > top + height)) {
            parent.scrollBy({ top: box.top - top + (box.height - height) / 2, behavior: "instant" });
          }
        }
      }
      // A matching DOM value behind a modal is not a visible result. Sample
      // rendered text runs instead of the empty area of their container.
      const exposed = (owner: Element, rect: DOMRect) => {
        if (!owner.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
            rect.width < 1 || rect.height < 1) return false;
        return [0.1, 0.5, 0.9].every(fraction => {
          const hit = document.elementFromPoint(rect.left + rect.width * fraction, rect.top + rect.height / 2);
          return hit === owner || (hit !== null && owner.contains(hit));
        });
      };
      const rect = element.getBoundingClientRect();
      if (property === "touchTargets") {
        const selector = 'button, [role="button"], input[type="submit"], input[type="button"], input[type="reset"]';
        const buttons = Array.from(element.querySelectorAll(selector));
        if (element.matches(selector)) buttons.unshift(element);
        const controls = buttons.filter(control => control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
        if (!controls.length || controls.length > 128) return null;
        const boxes = controls.map(control => control.getBoundingClientRect());
        const reachable = (control: Element, box: DOMRect) => {
          if (getComputedStyle(control).pointerEvents === "none") return false;
          for (let p = control.parentElement; p && p !== document.scrollingElement; p = p.parentElement) {
            const { overflowX, overflowY } = getComputedStyle(p);
            const region = p.getBoundingClientRect();
            const left = region.left + p.clientLeft, top = region.top + p.clientTop;
            if (overflowX !== "visible" && (box.left < left || box.right > left + p.clientWidth)) return false;
            if (["hidden", "clip"].includes(overflowY) && (box.top < top || box.bottom > top + p.clientHeight)) return false;
          }
          return [0.1, 0.5, 0.9].every(f => {
            const y = box.top + box.height * f;
            return y < 0 || y >= innerHeight || [0.1, 0.5, 0.9].every(g =>
              control.contains(document.elementFromPoint(box.left + box.width * g, y)));
          });
        };
        return String(boxes.every((a, i) => a.width >= 44 && a.height >= 44 &&
          a.left >= 0 && a.right <= document.documentElement.clientWidth && reachable(controls[i]!, a) &&
          boxes.every((b, j) => j <= i || Math.max(a.left - b.right, b.left - a.right,
            a.top - b.bottom, b.top - a.bottom) >= 8)));
      }
      if (property === "fits") {
        if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
            rect.width < 1 || rect.height < 1) return null;
        const viewport = document.documentElement.clientWidth;
        // Text inside a single-line editor scrolls independently of its outer control.
        const scrollable = element instanceof HTMLInputElement &&
          ["text", "search", "url", "tel", "email", "password"].includes(element.type);
        return String(rect.left >= -1 && rect.right <= viewport + 1 &&
          (scrollable || element.scrollWidth <= element.clientWidth + 1) &&
          document.documentElement.scrollWidth <= viewport + 1);
      }
      if (property !== "text") {
        if (!exposed(element, rect)) return null;
        if (property === "focused") return String(document.activeElement === element);
        if (property === "checked") {
          return element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type)
            ? String(element.checked) : null;
        }
        if (element instanceof HTMLInputElement && element.type === "password") return null;
        return element instanceof HTMLInputElement || element instanceof HTMLSelectElement ||
          element instanceof HTMLTextAreaElement ? element.value : null;
      }
      const probes: InkProbe[] = [];
      // Pointer-transparent covers are invisible to elementFromPoint. If one
      // crosses the target, also check the actual text paint.
      const nodes = document.getElementsByTagName("*");
      let checkPaint = nodes.length > 4096;
      for (let i = 0; !checkPaint && i < nodes.length; i++) {
        const layer = nodes[i]!;
        if (layer.contains(element) || getComputedStyle(layer).pointerEvents !== "none") continue;
        const box = layer.getBoundingClientRect();
        checkPaint = box.right > rect.left && box.left < rect.right && box.bottom > rect.top && box.top < rect.bottom;
      }
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let count = 0;
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim() || !node.parentElement) continue;
        const fill = getComputedStyle(node.parentElement).webkitTextFillColor;
        if (/^rgba\(.*,[ ]*0\)$/.test(fill)) return null;
        range.selectNodeContents(node);
        const lines = Array.from(range.getClientRects()).filter(line => line.width && line.height);
        count += lines.length;
        if (count > 4096) return null;
        if (!checkPaint && lines.every(line => exposed(node.parentElement!, line))) continue;
        // A visible prefix must not stand in for a covered value later in the line.
        for (const word of node.textContent.matchAll(/\S+/gu)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          for (const rect of range.getClientRects()) {
            if (!rect.width || !rect.height) continue;
            if (!checkPaint && exposed(node.parentElement, rect)) continue;
            if (probes.length >= 6 || !node.parentElement.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
                rect.left < -1 || rect.right > innerWidth + 1 || rect.top < 0 || rect.bottom > innerHeight) return null;
            const parts = [];
            for (let part: Element | null = node.parentElement; part?.parentElement; part = part.parentElement) {
              parts.unshift(":nth-child(" + (Array.prototype.indexOf.call(part.parentElement.children, part) + 1) + ")");
            }
            const x = Math.max(0, Math.floor(rect.x)), y = Math.floor(rect.y);
            probes.push({ path: ["html", ...parts].join(" > "),
              clip: { x, y, width: Math.ceil(rect.right) - x, height: Math.ceil(rect.bottom) - y } });
          }
        }
      }
      if (!count && !exposed(element, rect)) return null;
      return element instanceof HTMLElement ? { text: element.innerText, probes } : null;
    }, assertion.property);
    const actual = typeof sample === "string" ? sample : sample?.text ?? null;
    if (actual !== null) {
      if (actual.length > maxReading) throw new Error("Web reading exceeds limit");
      if (actual === assertion.equals) {
        if (++matches === 3) {
          if (sample && typeof sample === "object" && sample.probes.length) {
            if (!await painted(page, sample.probes, signal) || await target.innerText() !== actual) {
              matches = 0;
              if (performance.now() >= deadline) throw new Error("Text paint could not be confirmed");
              continue;
            }
          }
          return actual;
        }
      } else {
        matches = 0;
        if (performance.now() >= deadline) return actual;
      }
    } else matches = 0;
    if (performance.now() >= deadline) throw new Error("No stable visible result");
    await delay(75, undefined, { signal });
  }
}

export async function observeWeb(browser: Browser, check: WebCheck, work: string, files: readonly string[],
                                 screenshotPath: string, signal: AbortSignal, requiredScript?: string): Promise<WebReading> {
  signal.throwIfAborted();
  const resources = loadFiles(work, files);
  if (!resources.has("/" + check.entry)) throw new Error("Missing web entry");
  let loaded = !requiredScript;
  const context = await observerContext(browser, { width: check.width, height: check.height }, false);
  const cancel = () => { void context.close().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const result: WebReading = { completed: 0, blockedRequests: 0, errors: 0, failure: "entry", actual: null };
  try {
    signal.throwIfAborted();
    await context.routeWebSocket(/.*/, socket => {
      result.blockedRequests++;
      return socket.close();
    });
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      const resource = resources.get(url.pathname);
      if (url.origin === origin && !url.username && !url.password && request.method() === "GET" && resource) {
        if (request.resourceType() === "script" && url.pathname === "/" + requiredScript) loaded = true;
        return route.fulfill(resource);
      }
      result.blockedRequests++;
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    page.setDefaultTimeout(2_000);
    await validateSelectors(page, check);
    page.on("pageerror", () => { result.errors++; });
    page.on("console", message => { if (message.type() === "error") result.errors++; });
    page.on("dialog", dialog => { result.errors++; void dialog.dismiss().catch(() => {}); });
    try {
      await page.goto(origin + "/" + check.entry);
      result.failure = "action";
      for (const step of check.actions) {
        signal.throwIfAborted();
        if (step.action === "reload") await page.reload();
        else {
          const target = page.locator("css=" + step.selector);
          switch (step.action) {
            case "fill": await target.fill(step.value); break;
            case "press":
              await target.waitFor({ state: "visible" });
              if (!await target.isEnabled()) throw new Error("Disabled key target");
              await target.focus();
              if (!await target.evaluate(el => el === document.activeElement &&
                  el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))) {
                throw new Error("Unfocused key target");
              }
              await page.keyboard.press(step.key);
              break;
            case "doubleClick": await target.dblclick(); break;
            case "click": await target.click(); break;
            case "clickButton":
              await target.getByRole("button", { name: step.name, exact: true }).click();
              break;
            case "waitForText": {
              const acknowledgement = await readTarget(page,
                { selector: step.selector, property: "text", equals: step.value }, signal);
              if (acknowledgement !== step.value) throw new Error("Visible acknowledgement missing");
              break;
            }
          }
        }
        result.completed++;
      }
      result.failure = "assertion";
      result.actual = await readTarget(page, check.assertion, signal);
      result.failure = null;
    } catch (error) {
      signal.throwIfAborted();
      if (page.isClosed() || !browser.isConnected()) throw error;
      // Missing controls and inaccessible results are observed failures. Keep the last rendered state.
    }
    await page.screenshot({ path: screenshotPath, type: "png", timeout: 5_000 });
    signal.throwIfAborted();
    if (!loaded) result.errors++;
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
    await context.close();
  }
}
