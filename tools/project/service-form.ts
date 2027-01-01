import { setTimeout as delay } from "node:timers/promises";
import type { Browser, Page, Route } from "playwright";
import type { ServiceCheck } from "@hecue/contracts";
import { withService } from "../host/service.ts";
import { observerContext } from "../web/context.ts";
import { loadFiles } from "./browser.ts";
import type { ServiceReading } from "./service.ts";

type Send = Parameters<Parameters<typeof withService>[4]>[0];
type Rows = ServiceReading["rows"];
export type FormReading = {
  initial: string | null;
  edited: string | null;
  feedback: string | null;
  notices: string[];
  reloaded: string | null;
  fresh: string | null;
  before: Rows;
  committed: Rows;
  blockedRequests: number;
  errors: number;
  issue: "interaction" | "observation" | null;
};

const origin = "https://project.invalid";

// Wait for the application's asynchronous render. Retain the actual value
// even when it differs. Missing feedback is observable as an empty notice.
async function settle(read: () => Promise<string>, expected: string, signal: AbortSignal) {
  const deadline = performance.now() + 1_000;
  let previous: string | undefined;
  for (;;) {
    await delay(50, undefined, { signal });
    const value = await read();
    if ((value === expected && previous === value) || performance.now() >= deadline) return value;
    previous = value;
  }
}

async function field(page: Page, selector: string, value?: string): Promise<string> {
  const control = page.locator("css=" + selector);
  await control.first().waitFor({ state: "visible" });
  const type = await control.first().evaluate(el => el instanceof HTMLInputElement ? el.type : el.tagName);
  if (type === "radio") {
    const options = await control.evaluateAll(nodes => nodes.map(el => {
      if (!(el instanceof HTMLInputElement) || el.type !== "radio") throw new TypeError("Expected a radio group");
      return { checked: el.checked, value: el.value, name: el.name };
    }));
    if (!options[0]?.name || options.length > 128 || !options.every(o => o.name === options[0]!.name) ||
        new Set(options.map(o => o.value)).size !== options.length) throw new TypeError("Expected one named radio group");
    if (value !== undefined) {
      const index = options.findIndex(o => o.value === value);
      if (index < 0) throw new TypeError("Missing radio option");
      await control.nth(index).check();
      return field(page, selector);
    }
    const selected = options.findIndex(o => o.checked);
    if (selected < 0 || !await control.nth(selected).isVisible()) return "";
    return options[selected]!.value;
  }
  if (type === "checkbox") {
    if (value !== undefined) {
      if (value !== "true" && value !== "false") throw new TypeError("Use true or false for checkboxes");
      await control.setChecked(value === "true");
    }
    return String(await control.isChecked());
  }
  if (value !== undefined) {
    if (type === "SELECT") await control.selectOption(value);
    else await control.fill(value);
  }
  return control.inputValue();
}

async function watchNotices(page: Page, selector: string) {
  return page.evaluateHandle(css => {
    const seen: string[] = [];
    const visible = () => Array.from(document.querySelectorAll(css)).flatMap(el =>
      el instanceof HTMLElement && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      el.innerText ? [el.innerText.slice(0, 16385)] : []);
    let prior = visible();
    const record = () => {
      const current = visible();
      for (const text of current) if (!prior.includes(text) && seen.length <= 32) seen.push(text);
      prior = current;
    };
    const monitor = new MutationObserver(record);
    monitor.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    return () => {
      monitor.disconnect();
      return seen;
    };
  }, selector);
}

// Chromium cannot address a socket or the public network. Each stage forwards
// at most one specified request to the current isolated process. No browser
// cookies, authorization headers or arbitrary server response headers cross it.
export async function observeForm(
  check: ServiceCheck, source: string, state: string, signal: AbortSignal,
  view: { browser: Browser; files: readonly string[] },
  sameBody: (expected: string, actual: string) => boolean, inspect: () => Rows,
): Promise<ServiceReading> {
  const form = check.ui!;
  const resources = loadFiles(source, view.files.filter(path => path !== check.entry));
  const url = origin + "/" + form.entry;
  const ui: FormReading = {
    initial: null, edited: null, feedback: null, notices: [], reloaded: null, fresh: null,
    before: null, committed: null, blockedRequests: 0, errors: 0, issue: null,
  };
  const responses: ServiceReading["responses"] = [];
  type Stage = { send: Send; index: number; job?: Promise<void> };
  let active: Stage | undefined;
  async function handle(route: Route) {
    const req = route.request();
    const target = new URL(req.url());
    const path = target.pathname + target.search;
    if (target.href === origin + path) {
      const file = resources.get(target.pathname);
      if (req.method() === "GET" && file) return route.fulfill(file);
      const stage = active;
      if (stage && !stage.job) {
        const { index, send } = stage;
        const expected = check.requests[index]!;
        const body = req.postData() ?? "";
        if (expected.method === req.method() && expected.path === path && body.length <= 16384 &&
            sameBody(expected.body, body) && ["fetch", "xhr"].includes(req.resourceType())) {
          stage.job = (async () => {
            const response = index === 1 && form.injectRefusal
              ? { status: expected.status, body: expected.response }
              : await send({ method: req.method(), path, body });
            responses.push({ ...response, restarted: expected.restart });
            await route.fulfill({ ...response, contentType: "application/json" });
          })();
          // The stage awaits and propagates the original transport error.
          return stage.job.catch(() => route.abort("failed"));
        }
      }
    }
    ui.blockedRequests++;
    return route.abort("blockedbyclient");
  }

  async function step(index: number, send: Send, act: () => Promise<unknown>) {
    const stage: Stage = { index, send };
    active = stage;
    try {
      await act();
      const deadline = performance.now() + 1_500;
      while (!stage.job && performance.now() < deadline) await delay(25, undefined, { signal });
      if (!stage.job) ui.issue = index === 1 ? "interaction" : "observation";
    } finally {
      active = undefined;
      await stage.job;
    }
  }

  async function session(fresh: boolean) {
    const context = await observerContext(view.browser, { width: form.width, height: form.height }, false);
    const cancel = () => { void context.close().catch(() => {}); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      await context.routeWebSocket(/.*/, socket => { ui.blockedRequests++; return socket.close(); });
      await context.route("**/*", handle);
      const page = await context.newPage();
      page.setDefaultTimeout(2_000);
      page.on("pageerror", () => ui.errors++);
      page.on("dialog", dialog => { ui.errors++; void dialog.dismiss().catch(() => {}); });
      const selectors = [form.field, form.submit, form.notice, form.signIn ?? ""].filter(Boolean);
      await page.evaluate(list => { for (const css of list) document.querySelector(css); }, selectors);
      for (const css of selectors) await page.locator("css=" + css).count();
      const accepted = check.requests[1]!.status < 300;
      const final = accepted ? form.value : form.initial;
      const read = () => field(page, form.field);
      await withService(source, state, check.entry, signal, async send => {
        if (form.signIn) {
          await page.goto(url);
          await step(fresh ? 3 : 0, send, () => page.locator("css=" + form.signIn).click());
        } else await step(fresh ? 3 : 0, send, () => page.goto(url));
        if (ui.issue) return;
        if (fresh) ui.fresh = await settle(read, final, signal);
        else ui.initial = await settle(read, form.initial, signal);
      });
      if (fresh || ui.issue) return;
      ui.before = inspect();
      await withService(source, state, check.entry, signal, async send => {
        ui.edited = await field(page, form.field, form.value);
        const monitor = await watchNotices(page, form.notice);
        const notice = page.locator("css=" + form.notice);
        const feedback = () => notice.evaluateAll(nodes => nodes.flatMap(el =>
          el instanceof HTMLElement && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          el.innerText ? [el.innerText] : []).join("\n").slice(0, 16385));
        // Empty submit is reserved for the internal no-activation control.
        if (form.submit) {
          await step(1, send, () => page.locator("css=" + form.submit).click());
          ui.feedback = await settle(feedback, accepted ? form.success : form.refusal, signal);
        } else ui.feedback = await feedback();
        ui.notices = await monitor.evaluate(stop => stop());
        if (ui.issue) return;
        await step(2, send, () => page.reload());
        if (!ui.issue) ui.reloaded = await settle(read, final, signal);
      });
      ui.committed = inspect();
    } catch (error) {
      // A timed-out locator or navigation leaves an incomplete observation.
      // Never turn a canceled process or a storage/transport failure into a pass.
      signal.throwIfAborted();
      if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
      ui.issue = "observation";
    } finally {
      signal.removeEventListener("abort", cancel);
      await context.close();
    }
  }
  await session(false);
  if (!ui.issue) await session(true);
  signal.throwIfAborted();
  return { responses, ui, rows: ui.issue && !ui.committed ? null : inspect() };
}
