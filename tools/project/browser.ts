import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser, Page } from "playwright";
import type { WebCheck } from "@hecue/contracts";
import { observerContext } from "../web/context.ts";
import { clickWithNativeLabel } from "./label.ts";
import { captureDownloads, judgeDownload, type DownloadReading } from "./download.ts";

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

const targetStates = ["missing", "multiple", "transparent", "hidden", "covered", "unconfirmed"] as const;
type TargetState = typeof targetStates[number];

export type WebReading = {
  download?: DownloadReading;
  buttonDisabled?: true;
  targetState?: TargetState;
  completed: number;
  blockedRequests: number;
  errors: number;
  failure: "entry" | "action" | "assertion" | null;
  actual: string | null;
  acknowledgement?: string;
  visiblePeers?: { matchingText: string; count: number };
};

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// A selector such as "ul li:only-child label" tests both text and
// uniqueness. Only a simple, positive occurrence is safe to decompose.
// Nested negations, attributes, lists and arbitrary pseudo-classes opt out.
function uniqueness(check: WebCheck, result: WebReading) {
  const step = check.actions[result.completed];
  const target = result.failure === "action" && step?.action === "waitForText"
    ? { selector: step.selector, equals: step.value }
    : result.failure === "assertion" && check.assertion.property === "text" ? check.assertion : null;
  if (!target?.equals.trim()) return;
  const match = /^([.#\w\s>-]+):only-child((?:[.#][\w-]+)*)(?:\s+([.#\w-]+))?$/.exec(target.selector);
  if (!match || !/[\w-]$/.test(match[1]!)) return;
  return { original: target.selector, peers: match[1]!, modifier: match[2]!, label: match[3] ?? "", equals: target.equals };
}

async function countPeers(page: Page, check: WebCheck, result: WebReading, signal: AbortSignal) {
  const target = uniqueness(check, result);
  if (!target) return;
  const { equals, ...selectors } = target;
  let prior = 0;
  for (let i = 0; i < 3; i++) {
    if (i) await delay(75, undefined, { signal });
    const sample = await page.evaluate(({ original, peers, modifier, label }) => {
      if (document.querySelector(original)) return null;
      const rows = Array.from(document.querySelectorAll(peers));
      if (rows.length < 2 || rows.length > 128 || rows.some(r => r.parentElement !== rows[0]!.parentElement)) return null;
      const labels: string[] = [];
      let visible = 0, length = 0;
      for (const row of rows) {
        if (label && row.querySelectorAll(label).length > 1) return null;
        const node = label ? row.querySelector(label) : row;
        if (!(node instanceof HTMLElement) || !node.innerText.trim() ||
            !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        const rect = node.getBoundingClientRect();
        if (!rect.width || !rect.height || !node.contains(document.elementFromPoint(
          rect.left + rect.width / 2, rect.top + rect.height / 2))) continue;
        visible++;
        if (!modifier || row.matches(modifier)) {
          if ((length += node.innerText.length) > 65_536) return null;
          labels.push(node.innerText);
        }
      }
      return { visible, labels };
    }, selectors);
    if (!sample || sample.visible < 2 || (i && prior !== sample.visible) ||
        sample.labels.filter(text => text === equals).length !== 1) return;
    prior = sample.visible;
  }
  return { matchingText: equals, count: prior };
}

// Absence is measurable. A save that could not be inspected cannot establish a
// content violation or a successful delivery, even when the page looks correct.
export function unavailableDownload(check: WebCheck, reading: WebReading) {
  const capture = reading.download;
  if (!check.download || !capture || capture.file || capture.count !== 1 || capture.early ||
      reading.failure || reading.blockedRequests || reading.errors || reading.buttonDisabled ||
      reading.actual !== check.assertion.equals) return false;
  return !("source" in check.download) || (check.download.failFirst
    ? capture.requests === 2 && capture.beforeRetry === 1 : capture.requests === 1);
}

export function judgeWeb(check: WebCheck, reading: unknown): boolean {
  if (!reading || typeof reading !== "object" || Array.isArray(reading)
      || Object.keys(reading).sort().join() !==
        (Object.hasOwn(reading, "acknowledgement") ? "acknowledgement," : "") + "actual,blockedRequests," +
        (Object.hasOwn(reading, "buttonDisabled") ? "buttonDisabled," : "") + "completed," +
        (check.download ? "download," : "") + "errors,failure" +
        (Object.hasOwn(reading, "targetState") ? ",targetState" : "") +
        (Object.hasOwn(reading, "visiblePeers") ? ",visiblePeers" : "")) {
    throw new Error("Invalid web reading");
  }
  const { completed, blockedRequests, errors, failure, actual } = reading as WebReading;
  const steps = check.actions.length;
  if ("targetState" in reading && (failure !== "assertion" || "visiblePeers" in reading ||
      !targetStates.some(state => state === reading.targetState))) throw new Error("Invalid failure diagnosis");
  if ("visiblePeers" in reading) {
    const target = uniqueness(check, reading as WebReading);
    const proof = (reading as WebReading).visiblePeers;
    if (!target || !proof || "acknowledgement" in reading || Object.keys(proof).sort().join() !== "count,matchingText" ||
        proof.matchingText !== target.equals || !count(proof.count) || proof.count < 2 || proof.count > 128) {
      throw new Error("Invalid visible peer count");
    }
  }
  if ("acknowledgement" in reading) {
    const step = check.actions[completed];
    if (failure !== "action" || step?.action !== "waitForText" || typeof reading.acknowledgement !== "string" ||
        reading.acknowledgement.length > maxReading || reading.acknowledgement === step.value) {
      throw new Error("Invalid web acknowledgement");
    }
  }
  if (!count(completed) || completed > steps || !count(blockedRequests) || !count(errors)
      || ![null, "entry", "action", "assertion"].includes(failure)
      || (failure === "entry" ? completed !== 0 : failure === "action" ? completed >= steps : completed !== steps)
      || (check.assertion.property === "emptyList" && actual !== null && actual !== "true" && actual !== "false")
      || (failure === null ? typeof actual !== "string" || actual.length > maxReading : actual !== null)) {
    throw new Error("Invalid web reading");
  }
  if ("buttonDisabled" in reading && (reading.buttonDisabled !== true || failure ||
      check.assertion.property !== "buttonReady" || actual !== check.assertion.equals)) {
    throw new Error("Invalid disabled button evidence");
  }
  const downloaded = !check.download || judgeDownload(check.download, (reading as WebReading).download);
  return downloaded && !failure && !blockedRequests && !errors && !("buttonDisabled" in reading) && actual === check.assertion.equals;
}

// Resolve only operator-selected files before the browser starts. No request ever becomes a filesystem path.
export function loadFiles(work: string, files: readonly string[], downloads = false) {
  const root = realpathSync(work);
  const policy = downloads ? { ...headers,
    "content-security-policy": headers["content-security-policy"] + " allow-downloads" } : headers;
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
    return ["/" + file, { body: readFileSync(path), contentType, headers: policy }];
  }));
}

// Validate the operator's CSS on about:blank, before loading project scripts or
// recording failures. An empty match is valid and will be tested on the site.
async function validateSelectors(page: Page, check: WebCheck) {
  const selectors = check.actions.flatMap((step, index) => !("selector" in step) ? []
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

async function readTarget(page: Page, assertion: WebCheck["assertion"], signal: AbortSignal,
                          confirmMismatch = false, buttonName?: string, reading?: WebReading) {
  const scope = page.locator("css=" + assertion.selector);
  // A wait for a named button still needs a single exposed match with
  // that exact rendered text. The name alone cannot satisfy the wait.
  const named = assertion.property === "buttonReady";
  const target = named ? scope.getByRole("button", { name: assertion.equals, exact: true })
    : buttonName ? scope.and(page.getByRole("button", { name: buttonName, exact: true })) : scope;
  const disabled = named && await target.isDisabled();
  if (named && !disabled) await target.click({ trial: true });
  const deadline = performance.now() + 2_000;
  // Require consecutive visible samples so a brief optimistic message is insufficient.
  // The page never receives the expected value.
  let matches = 0;
  let prior: string | null = null;
  let repeats = 0;
  // A replacement node with the same selector cannot confirm an earlier list sample.
  const list = ["emptyList", "listText"].includes(assertion.property) ? await target.elementHandle() : null;
  for (;;) {
    signal.throwIfAborted();
    await target.waitFor({ state: assertion.property === "visible" || list ? "attached" : "visible" });
    if (named && await target.isDisabled() !== disabled) throw new Error("Button state changed");
    const sample = await target.evaluate((element, { property, list }) => {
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
          // An action button can cover a direct text node in the same row.
          // Its hit cannot certify the underlying record.
          return hit === owner || (property !== "listText" && hit !== null && owner.contains(hit));
        });
      };
      const rect = element.getBoundingClientRect();
      if (property === "emptyList") {
        if (element !== list || !element.isConnected ||
            !(element instanceof HTMLUListElement || element instanceof HTMLOListElement) ||
            rect.width < 1 || rect.left < 0 || rect.right > document.documentElement.clientWidth ||
            rect.top < 0 || rect.top >= innerHeight || rect.bottom > innerHeight) return null;
        const suppressed = '[hidden], [inert], [aria-hidden="true" i]';
        if (element.closest(suppressed) ||
            !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) return null;
        for (let node: Element | null = element; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.visibility !== "visible" || style.contentVisibility === "hidden" ||
              style.clipPath !== "none" || style.clip !== "auto") return null;
          const box = node.getBoundingClientRect();
          const left = box.left + node.clientLeft, top = box.top + node.clientTop;
          if (style.overflowX !== "visible" && (rect.left < left || rect.right > left + node.clientWidth)) return null;
          if (style.overflowY !== "visible" && (rect.top < top || rect.top >= top + node.clientHeight ||
              rect.bottom > top + node.clientHeight)) return null;
        }
        // With collapsed margins the next heading may start on this exact
        // boundary. Require exposed surrounding content on at least one side.
        if (rect.height === 0) {
          if (![rect.top, rect.top - 1].some(y => [0.1, 0.5, 0.9].every(f =>
            document.elementFromPoint(rect.left + rect.width * f, y)?.contains(element)))) return null;
        } else if (!exposed(element, rect)) return null;
        const rows = element.querySelectorAll('li, [role="listitem" i]');
        if (!rows.length && !element.textContent?.trim()) return "true";
        // A stale hidden row prevents proof of emptiness. It cannot prove a
        // populated result either unless a row is actually observable.
        if (!rows.length) return element.innerText.trim() ? "false" : null;
        for (const row of rows) {
          if (!row.closest(suppressed) && exposed(row, row.getBoundingClientRect())) return "false";
        }
        return null;
      }
      if (property === "visible") {
        if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
            rect.width < 1 || rect.height < 1) return "false";
        return exposed(element, rect) ? "true" : null;
      }
      if (property === "expanded") {
        const state = element.getAttribute("aria-expanded");
        if (!exposed(element, rect) || (state !== "true" && state !== "false")) return null;
        const id = element.getAttribute("aria-controls");
        if (id) {
          const region = document.getElementById(id);
          if (!region || String(region.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
              region.getBoundingClientRect().width >= 1 && region.getBoundingClientRect().height >= 1) !== state) return null;
        }
        return state;
      }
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
      if (property === "buttonReady" && (!exposed(element, rect) || element.closest("[inert]"))) return null;
      if (property !== "text" && property !== "buttonReady" && property !== "listText") {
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
      // Measure rows independently of wrapping and action labels. Never
      // infer an empty state or button usability from record contents.
      const rows = new Map<Element, string[]>();
      if (property === "listText") {
        if (element !== list || !(element instanceof HTMLUListElement || element instanceof HTMLOListElement) ||
            !element.isConnected || element.closest('[hidden],[inert],[aria-hidden="true" i]') ||
            element.querySelector("ol, ul") || element.children.length > 512) return null;
        let top = -Infinity;
        for (const row of element.children) {
          if (row.tagName !== "LI") return null;
          if (getComputedStyle(row).display === "none") continue;
          const box = row.getBoundingClientRect();
          if (box.top < top || box.width < 1 || box.height < 1 ||
              !row.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
          rows.set(row, []);
          top = box.top;
        }
        if (!rows.size) return null;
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
        if (property === "listText") {
          const row = node.parentElement.closest("li");
          if (!row || row.parentElement !== element) return null;
          if (!rows.has(row) || node.parentElement.closest('button,[role="button" i]')) continue;
          if (node.parentElement.closest('[hidden],[inert],[aria-hidden="true" i]') ||
              !node.parentElement.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
          rows.get(row)!.push(node.textContent.trim().replace(/\s+/gu, " "));
        }
        const fill = getComputedStyle(node.parentElement).webkitTextFillColor;
        if (/^rgba\(.*,[ ]*0\)$/.test(fill)) return null;
        range.selectNodeContents(node);
        const lines = Array.from(range.getClientRects()).filter(line => line.width && line.height);
        if (property === "listText" && !lines.length) return null;
        count += lines.length;
        if (count > 4096) return null;
        if (property !== "listText" && !checkPaint && lines.every(line => exposed(node.parentElement!, line))) continue;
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
      if (property === "listText") {
        // A probe for the whole container cannot attest a particular row.
        if (probes.length || [...rows.values()].some(parts => !parts.length)) return null;
        return [...rows.values()].map(parts => parts.join(" ")).join("\n");
      }
      if (!count && !exposed(element, rect)) return null;
      return element instanceof HTMLElement ? { text: element.innerText, probes } : null;
    }, { property: assertion.property, list });
    const actual = typeof sample === "string" ? sample : sample?.text ?? null;
    repeats = actual === prior ? repeats + 1 : 1;
    prior = actual;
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
          if (named && (await target.isDisabled() !== disabled || !await target.isVisible())) {
            throw new Error("Button became unavailable");
          }
          if (disabled) {
            if (!reading) throw new Error("Missing button reading");
            reading.buttonDisabled = true;
          }
          return actual;
        }
      } else {
        matches = 0;
        if (performance.now() >= deadline) {
          if (confirmMismatch && (repeats < 3 || (sample && typeof sample === "object" && sample.probes.length &&
              (!await painted(page, sample.probes, signal) || await target.innerText() !== actual)))) {
            throw new Error("Unconfirmed result");
          }
          return actual;
        }
      }
    } else matches = 0;
    if (performance.now() >= deadline) throw new Error("No stable visible result");
    await delay(75, undefined, { signal });
  }
}

export type PressedButton = { name: string; pressed: boolean };

// Record actual acknowledgements, omitting the test's expected strings.
// Traverse the next few controls only after the terminal screenshot. The
// programmatic focus used by press cannot establish keyboard reachability.
export type Journey = {
  messages: { step: number; text: string }[];
  tabs: { name: string; inRegion: boolean; visible: boolean }[];
  pressed?: PressedButton[];
};

// Read Chromium's computed button name and state, never an accessible-tree
// dump. A role search for pressed:false alone also matches ordinary buttons.
async function pressedButtons(page: Page): Promise<PressedButton[]> {
  const session = await page.context().newCDPSession(page);
  const buttons: PressedButton[] = [];
  try {
    const { root } = await session.send("DOM.getDocument", { depth: 0 });
    const { nodeIds } = await session.send("DOM.querySelectorAll", {
      nodeId: root.nodeId,
      selector: ':is(button,[role~="button" i]):not(input,textarea,select):is([aria-pressed="true" i],[aria-pressed="false" i])',
    });
    for (const nodeId of nodeIds.slice(0, 32)) {
      const tree = await session.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
      const node = tree.nodes[0];
      if (!node || node.ignored || node.role?.value !== "button" || typeof node.name?.value !== "string") continue;
      const value = node.properties?.find(p => p.name === "pressed")?.value;
      if (value?.type !== "tristate" || (value.value !== "true" && value.value !== "false")) continue;
      const name = node.name.value.replace(/\s+/gu, " ").trim();
      if (!name || name.length > 96 || !name.isWellFormed() || /[\p{Cc}\p{Cf}]/u.test(name) ||
          buttons.some(button => button.name === name)) continue;
      // Cross-check the live control. Skip ambiguous names, stale states and
      // controls outside the final viewport without changing scroll or focus.
      const state = await page.getByRole("button", { name, exact: true }).evaluateAll(matches => {
        // Chromium can derive a name from a hidden label or the current
        // value of an embedded or referenced field. Keep those names local.
        const fields = 'input,textarea,select,[contenteditable],[role="textbox" i],[role="combobox" i],[role="spinbutton" i]';
        const safe = (el: Element | null) => el && !el.closest(fields + ',[hidden],[inert],[aria-hidden="true" i]') &&
          !el.querySelector(fields + ",[aria-labelledby]") &&
          el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true });
        const visible = matches.filter(el => {
          if (!safe(el)) return false;
          const ids = el.getAttribute("aria-labelledby")?.trim().split(/\s+/) ?? [];
          if (ids.length > 8 || ids.some(id => !safe(document.getElementById(id)))) return false;
          if (el instanceof HTMLButtonElement && Array.from(el.labels).some(label => !safe(label))) return false;
          const rect = el.getBoundingClientRect();
          return rect.width >= 1 && rect.height >= 1 && rect.left >= 0 && rect.top >= 0 &&
            rect.right <= innerWidth && rect.bottom <= innerHeight &&
            el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
        });
        return visible.length === 1 ? visible[0]!.getAttribute("aria-pressed")?.toLowerCase() : null;
      });
      if (state !== value.value) continue;
      buttons.push({ name, pressed: value.value === "true" });
      if (buttons.length === 8) break;
    }
    return buttons;
  } finally { await session.detach(); }
}

async function followDisclosure(page: Page, journey: Journey) {
  const region = await page.evaluate(() => {
    const active = document.activeElement;
    return active?.getAttribute("aria-expanded") === "true" && active.getAttribute("aria-controls");
  });
  if (!region) return;
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(id => {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement) || el === document.body) return;
      const rect = el.getBoundingClientRect();
      return {
        name: (el.getAttribute("aria-label") || el.innerText || el.tagName).trim().slice(0, 96),
        inRegion: !!document.getElementById(id)?.contains(el),
        visible: el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
      };
    }, region);
    if (!focus) break;
    journey.tabs.push(focus);
    if (focus.inRegion) break;
  }
}

// Take a diagnostic sample only after the assertion failed. A later sample
// cannot make an unobservable outcome pass or prove a behavioral difference.
async function diagnoseTarget(page: Page, assertion: WebCheck["assertion"]): Promise<TargetState> {
  const scope = page.locator("css=" + assertion.selector);
  const target = assertion.property === "buttonReady" ? scope.getByRole("button", { name: assertion.equals, exact: true }) : scope;
  return target.evaluateAll((targets): TargetState => {
    if (!targets.length) return "missing";
    if (targets.length > 1) return "multiple";
    const el = targets[0]!;
    const rect = el.getBoundingClientRect();
    if (!el.checkVisibility({ checkVisibilityCSS: true }) || rect.width < 1 || rect.height < 1) return "hidden";
    if (!el.checkVisibility({ checkOpacity: true })) return "transparent";
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return !hit || !el.contains(hit) ? "covered" : "unconfirmed";
  });
}

export async function observeWeb(browser: Browser, check: WebCheck, work: string, files: readonly string[],
                                 screenshotPath: string | undefined, signal: AbortSignal, requiredScript?: string,
                                 visit?: (page: Page, step: number) => Promise<void>,
                                 mode: "legacy" | "review" | "comparison" = "legacy", journey?: Journey,
                                 nativeLabels = false): Promise<WebReading> {
  const captureMismatch = mode !== "legacy";
  signal.throwIfAborted();
  const resources = loadFiles(work, files, !!check.download);
  if (!resources.has("/" + check.entry)) throw new Error("Missing web entry");
  const asset = check.download && "source" in check.download ? "/" + check.download.source : undefined;
  if (asset && !resources.has(asset)) throw new Error("Missing download source");
  let loaded = !requiredScript;
  const context = await observerContext(browser, { width: check.width, height: check.height }, !!check.download);
  const cancel = () => { void context.close().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const result: WebReading = { completed: 0, blockedRequests: 0, errors: 0, failure: "entry", actual: null };
  try {
    signal.throwIfAborted();
    const downloads = check.download && captureDownloads(context, check, asset ? resources.get(asset)!.body : undefined);
    await context.routeWebSocket(/.*/, socket => {
      result.blockedRequests++;
      return socket.close();
    });
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      const resource = resources.get(url.pathname);
      if (url.origin === origin && !url.username && !url.password && request.method() === "GET" && resource) {
        if (url.pathname === asset && downloads?.refuse()) {
          return route.fulfill({ status: 503, body: "", headers: resource.headers });
        }
        if (request.resourceType() === "script" && url.pathname === "/" + requiredScript) loaded = true;
        return route.fulfill(resource);
      }
      result.blockedRequests++;
      return route.abort("blockedbyclient");
    });
    const open = async () => {
      const page = await context.newPage();
      page.setDefaultTimeout(2_000);
      page.on("pageerror", () => { result.errors++; });
      page.on("console", message => {
        if (message.type() !== "error") return;
        if (asset && message.location().url.split("?")[0] === origin + asset &&
            downloads?.expectedConsoleError(message.text())) return;
        result.errors++;
      });
      page.on("dialog", dialog => { result.errors++; void dialog.dismiss().catch(() => {}); });
      return page;
    };
    let page = await open();
    await validateSelectors(page, check);
    let sampling = false;
    async function sample() {
      sampling = true;
      await visit!(page, result.completed);
      sampling = false;
    }
    try {
      await page.goto(origin + "/" + check.entry);
      result.failure = "action";
      if (visit && check.actions.length) await sample();
      for (const step of check.actions) {
        signal.throwIfAborted();
        downloads?.begin(result.completed);
        if (step.action === "reload") await page.reload();
        else if (step.action === "reopen") {
          await page.close();
          page = await open();
          await page.goto(origin + "/" + check.entry);
        } else {
          const scope = page.locator("css=" + step.selector);
          const target = step.action === "pressButton" || step.action === "clickButton"
            ? scope.getByRole("button", { name: step.name, exact: true }) : scope;
          switch (step.action) {
            case "probeClick": {
              // Negative controls can legitimately be disabled. Use a real
              // pointer, so Chromium decides whether to dispatch activation.
              await target.scrollIntoViewIfNeeded();
              const point = await target.evaluate(el => {
                if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
                const box = el.getBoundingClientRect();
                const x = box.left + box.width / 2, y = box.top + box.height / 2;
                return box.width && box.height && el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
              });
              if (!point) throw new Error("Cannot hit the negative control");
              await page.mouse.move(point.x, point.y);
              if (!await target.evaluate((el, p) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
                  el.contains(document.elementFromPoint(p.x, p.y)), point)) throw new Error("Target moved");
              await page.mouse.click(point.x, point.y);
              break;
            }
            case "fill": await target.fill(step.value); break;
            case "select": {
              // A matching label alone is ambiguous. Select only an exposed
              // single-choice control with one available option of this value.
              await target.click({ trial: true });
              const available = await target.evaluate((el, value) => {
                if (!(el instanceof HTMLSelectElement) || el.multiple ||
                    !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
                    el.closest('[inert],[aria-hidden="true" i]')) return false;
                const matches = [...el.options].filter(option => option.value === value);
                const option = matches[0];
                if (matches.length !== 1 || !option || option.matches(":disabled") ||
                    option.closest('[hidden],[inert],[aria-hidden="true" i],[aria-disabled="true" i]')) return false;
                // Native options do not have layout boxes in a closed menu.
                // Inspect the menu item's own CSS and its optional group.
                for (let node: Element | null = option; node && node !== el; node = node.parentElement) {
                  const style = getComputedStyle(node);
                  if (style.display === "none" || style.visibility !== "visible") return false;
                }
                return true;
              }, step.value);
              if (!available) throw new Error("Option unavailable or ambiguous");
              const chosen = await target.selectOption({ value: step.value });
              if (chosen.length !== 1 || chosen[0] !== step.value) throw new Error("Selection changed");
              break;
            }
            case "pressButton":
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
            case "click": await (nativeLabels ? clickWithNativeLabel(target) : target.click()); break;
            case "clickButton":
              await target.click();
              break;
            case "waitForText": {
              const acknowledgement = await readTarget(page,
                { selector: step.selector, property: "text", equals: step.value }, signal, captureMismatch,
                nativeLabels && step.selector.trim() === "button" ? step.value : undefined);
              if (acknowledgement !== step.value) {
                if (captureMismatch) result.acknowledgement = acknowledgement;
                throw new Error("Visible acknowledgement missing");
              }
              downloads?.feedback();
              journey?.messages.push({ step: result.completed, text: acknowledgement.slice(0, 300) });
              break;
            }
          }
        }
        result.completed++;
        if (visit && result.completed < check.actions.length) await sample();
      }
      result.failure = "assertion";
      result.actual = await readTarget(page, check.assertion, signal, captureMismatch, undefined, result);
      result.failure = null;
      if (visit) await sample();
    } catch (error) {
      signal.throwIfAborted();
      if (sampling || page.isClosed() || !browser.isConnected()) throw error;
      if (journey && result.failure === "assertion" && mode === "review") {
        result.targetState = await diagnoseTarget(page, check.assertion);
      }
      // Missing controls alone supply no evidence of a behavioral difference.
      if (mode === "comparison" && result.acknowledgement === undefined) {
        const peers = await countPeers(page, check, result, signal);
        if (peers) result.visiblePeers = peers;
      }
    }
    if (downloads) result.download = await downloads.finish(signal, screenshotPath && join(dirname(screenshotPath), check.id + ".download"));
    if (screenshotPath) await page.screenshot({ path: screenshotPath, type: "png", timeout: 5_000 });
    signal.throwIfAborted();
    if (journey?.pressed && !result.failure) journey.pressed = await pressedButtons(page);
    if (journey && !result.failure && check.actions.some(s => s.action === "press" || s.action === "pressButton")) await followDisclosure(page, journey);
    if (!loaded) result.errors++;
    return result;
  } finally {
    signal.removeEventListener("abort", cancel);
    await context.close();
  }
}
