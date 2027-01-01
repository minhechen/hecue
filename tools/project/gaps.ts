import { effectCoverage } from "./effects.ts";
import { isDeepStrictEqual } from "node:util";
import type { Plan, ProjectSpec, ServiceCheck, WebCheck } from "@hecue/contracts";

type Check = ProjectSpec["checks"][number];
type Gap = { check: Check; reason: string; kind: string };
type Scenario = WebCheck | ServiceCheck;

// A different answer, viewport or synchronization wait does not change the
// scenario. Compare typed stimuli rather than model-generated object key order.
function parsed(body: string): unknown {
  try { return JSON.parse(body); }
  catch { return body; }
}

function stimulus(check: Scenario) {
  if (check.kind === "service") return [check.entry,
    check.requests.map(({ method, path, body, restart }) => [method, path, parsed(body), restart])];
  return [check.entry, check.assertion.selector, check.assertion.property,
    check.actions.filter(a => a.action !== "waitForText").map(a => {
      if (!("selector" in a)) return [a.action];
      if (a.action === "pressButton") return [a.action, a.selector, a.name, a.key];
      return [a.action, a.selector, a.action === "fill" || a.action === "select" ? a.value : a.action === "press" ? a.key :
        a.action === "clickButton" ? a.name : null];
    })];
}

function hasData(response: string) {
  const value = parsed(response);
  if (typeof value === "string") return Boolean(value.trim());
  return value !== null && (typeof value !== "object" || Object.keys(value).length > 0);
}

function persistence(request: string, boundary: RegExp) {
  return request.split(/[.!?;\n\u3002\uff01\uff1f]/).some(part => boundary.test(part) &&
    /\b(remember|preserve|keep|retain|persist\w*|restor\w*|surviv\w*)\b|\u8bb0\u4f4f|\u4fdd\u7559|\u6062\u590d|\u6301\u4e45/i.test(part) &&
    !/\b(not|never|forget|discard|reset|expire\w*|only once|once only|one (?:page )?(?:reload|refresh|restart) only)\b|n't\b|\u4e0d|\u91cd\u7f6e/i.test(part));
}

type CoverageGap = { kind: string; cases: string[]; suggestion: string };

function example(check: Check) {
  if (check.kind === "node") return [check.args, check.stdin];
  if (check.kind === "module") return parsed(check.arguments);
  return stimulus(check);
}

// A create can be checked by fetching the new member. An update or delete
// can be checked by reading its collection. A shared prefix alone is weak.
function relatedRead(write: ServiceCheck["requests"][number], path: string) {
  const resource = (value: string) => value.split("?")[0]!.replace(/\/$/, "");
  const saved = resource(write.path), read = resource(path);
  if (saved === read) return true;
  if (!saved || !read) return false;
  return write.method === "POST" ? read.slice(0, read.lastIndexOf("/")) === saved
    : saved.slice(0, saved.lastIndexOf("/")) === read;
}

// Review coverage only. A missing example is neither a failed observation nor
// permission to change a locked plan. Keep inputs and expected answers private.
export function gaps(plan: Plan): CoverageGap[] {
  if (!plan.project || (plan.intent && plan.intent.stage !== "locked")) return [];
  const { checks } = plan.project;
  const category = (c: Check) => plan.intent?.categories[checks.indexOf(c)];
  const result = new Map<string, CoverageGap>();
  for (const row of effectCoverage(plan)) {
    if (!row.cases.length) result.set(row.effect, { kind: row.effect, cases: [], suggestion: row.advice });
  }
  function suggest(kind: string, check: Check, suggestion: string) {
    const gap = result.get(kind) ?? { kind, cases: [], suggestion };
    if (!gap.cases.includes(check.id)) gap.cases.push(check.id);
    result.set(kind, gap);
  }
  for (const check of checks) {
    const peers = checks.filter(c => c.kind === check.kind && c.entry === check.entry &&
      (check.kind !== "module" || (c.kind === "module" && c.exportName === check.exportName)));
    if (category(check) === "control") continue;
    const missingControl = plan.intent
      ? category(check) === "target" && !peers.some(c => category(c) === "control")
      : peers.every(c => c === check || isDeepStrictEqual(example(c), example(check)));
    if (missingControl) {
      suggest("control", check, "Try a neighboring input with known behavior and check that it stays unchanged.");
    }
    const negative = peers.some(c => category(c) === "failure" || category(c) === "recovery");
    const edge = negative || peers.some(c => category(c) === "boundary");
    if (check.kind === "node" && !edge && !peers.some(c => c.kind === "node" &&
        (c.exitCode !== 0 || (!c.args.length && !c.stdin.trim()) || c.args.some(a => !a.trim())))) {
      suggest("node-edge", check, "Try empty or missing input and specify the expected output, error stream and exit code.");
    }
    if (check.kind === "module" && !edge && !peers.some(c => {
      if (c.kind !== "module") return false;
      const args: unknown[] = JSON.parse(c.arguments);
      return !args.length || args.some(a => a === null || a === 0 || a === "" ||
        (typeof a === "object" && !Object.keys(a).length));
    })) {
      suggest("module-edge", check, "Choose a boundary value allowed by the export and check its exact result.");
    }
    if (check.kind === "web") {
      const pages = peers.filter(c => c.kind === "web");
      // press focuses its selector first. A previous key sent to the
      // destination can leave a focus assertion true even without Tab.
      const keys = check.actions.filter(a => a.action !== "waitForText");
      const last = keys.at(-1), previous = keys.at(-2);
      if (last?.action === "press" && last.key === "Tab" &&
          check.assertion.property === "focused" && check.assertion.equals === "true" &&
          previous?.action === "press" && previous.key !== "Tab" && previous.selector === check.assertion.selector &&
          !pages.some(p => p.actions.length === 1 && isDeepStrictEqual(p.actions[0], last) &&
            isDeepStrictEqual(p.assertion, check.assertion) && p.width === check.width && p.height === check.height)) {
        suggest("keyboard-focus", check, "Check Tab order separately. Start on the previous control without first focusing the expected destination.");
      }
      for (const action of check.actions) {
        const edit = action.action === "fill" && action.value.trim();
        const choice = action.action === "select";
        const toggle = ["checked", "expanded"].includes(check.assertion.property) &&
          (action.action === "click" || action.action === "clickButton" || action.action === "pressButton");
        if (!edit && !toggle && !choice) continue;
        const changes = (a: WebCheck["actions"][number]) => a.action === action.action &&
          a.selector === action.selector && (a.action !== "fill" || !!a.value.trim()) &&
          (a.action !== "select" || (choice && a.value === action.value));
        if (!pages.some(page => {
          if (page.assertion.selector !== check.assertion.selector ||
              page.assertion.property !== check.assertion.property) return false;
          const reload = page.actions.findLastIndex(a => a.action === "reload" || a.action === "reopen");
          const change = page.actions.findLastIndex(changes);
          const last = page.actions[change];
          // Another input can mirror the edit, but its default value proves nothing.
          if (last?.action === "fill" && page.assertion.property === "value" &&
              page.assertion.selector !== last.selector && page.assertion.equals !== last.value) return false;
          return change >= 0 && reload > change && page.actions.slice(reload + 1).every(a => a.action === "waitForText") &&
            !["fits", "touchTargets", "focused"].includes(page.assertion.property);
        })) {
          suggest("web-reload", check, "If changes should persist, reload after the interaction and check the restored state before editing again.");
        }
        if (edit && !pages.some(page => {
          if (page.actions.some(a => a.action === "fill" && a.selector === action.selector && !a.value.trim())) return true;
          return page.actions.some(changes) && (category(page) === "failure" || category(page) === "recovery" ||
            page.actions.some(a => a.action === "press" && a.key === "Escape"));
        })) {
          suggest("web-negative", check, "If clearing or cancelling is supported, try it and check the visible result and any previously saved state.");
        }
      }
    }
    if (check.kind === "service") {
      const index = check.requests.findLastIndex(r => r.method !== "GET" && r.status < 300);
      const write = check.requests[index];
      if (!write) continue;
      if (!check.database && !check.requests.slice(index + 1).some(r => r.method === "GET" && relatedRead(write, r.path) &&
          (r.status < 300 || (write.method === "DELETE" && r.status === 404)))) {
        suggest("service-readback", check, "If the write changes stored state, read it back in the same scenario and check the resulting data.");
      }
      if (!peers.some(c => c.kind === "service" && c.requests.some(r =>
          r.method === write.method && r.path === write.path && r.status >= 400 && r.status < 500))) {
        suggest("service-rejection", check, "If the endpoint rejects invalid writes, check the response and verify that prior data stays intact.");
      }
    }
  }
  return [...result.values()];
}

// Reuse only existing actions and expected results. These are bounded
// robustness hypotheses, generated before the plan is locked. No observation
// of a proposed fix supplies an expected answer.
export function discoverGaps(spec: ProjectSpec): Gap[] {
  const max = Math.min(4, 32 - spec.checks.length);
  if (max <= 0) return [];
  const { request } = spec;
  const web = persistence(request, /\b(reloads?|refresh(?:es)?|reopening)\b|\u5237\u65b0|\u91cd\u65b0\u52a0\u8f7d/i);
  const service = persistence(request, /\brestarts?\b|\u91cd\u542f/i);
  const keyboard = request.split(/[.!?;\n\u3002\uff01\uff1f]/).some(part =>
    /\bkeyboard\b|\u952e\u76d8/i.test(part) && !/\b(no|not|never|without|ignore)\b|n't\b|\u4e0d/i.test(part));
  const draft = /\bdrafts?\b|\u8349\u7a3f/i.test(request);
  const independent = /\bindependently\b|\bone field\b|\beither field\b|\u72ec\u7acb/i.test(request);
  const typing = /\bas (?:I|we|you|users?) type\b|\bautosav\w*\b|\u81ea\u52a8\u4fdd\u5b58/i.test(request);
  const used = new Set(spec.checks.map(c => c.id.toLowerCase()));
  const seen = spec.checks.flatMap(c => c.kind === "web" || c.kind === "service" ? [stimulus(c)] : []);
  const byKind = new Map<string, Gap[]>();
  function offer(check: Scenario, kind: string, hypothesis: string) {
    const key = stimulus(check);
    if (seen.some(input => isDeepStrictEqual(input, key))) return;
    seen.push(key);
    const reason = hypothesis + " (robustness hypothesis from " + check.id + ").";
    if (!byKind.has(kind)) byKind.set(kind, []);
    byKind.get(kind)!.push({ check, reason, kind });
  }

  for (const check of spec.checks) {
    if (/^explore-/i.test(check.id)) continue;
    if (service && check.kind === "service") {
      if (check.ui) continue;
      const requests = check.requests;
      const last = requests.at(-1)!;
      if (last.restart && last.method === "GET" && last.status < 300 && last.status !== 204 &&
          hasData(last.response) && requests.length < 12 &&
          requests.filter(r => r.restart).length === 1 &&
          requests.some(r => r.method !== "GET" && r.method !== "DELETE" && r.status < 300)) {
        offer({ ...check, requests: [...requests, last] }, "second-restart",
          "Check whether reading the restored data consumes it before a second restart");
      }
      continue;
    }
    if (keyboard && check.kind === "web") {
      const index = check.actions.findLastIndex(a => a.action === "clickButton");
      const button = check.actions[index];
      if (button?.action === "clickButton" && request.includes(button.name) &&
          !check.actions.slice(index + 1).some(a => !["waitForText", "reload", "reopen"].includes(a.action))) {
        const actions = check.actions.map((a, i) => i === index ?
          { ...button, action: "pressButton" as const, key: "Enter" as const } : a);
        offer({ ...check, actions }, "named-keyboard", "Check keyboard activation of the requested button with the same result");
      }
    }
    if (!web || check.kind !== "web" || check.download || check.actions.some(a => a.action === "reopen")) continue;
    const { actions, assertion } = check;
    const index = actions.findLastIndex(a => a.action === "reload");
    if (index <= 0 || actions.slice(index + 1).some(a => a.action !== "waitForText") ||
        !["text", "value", "checked", "expanded", "visible", "emptyList", "listText", "buttonReady"].includes(assertion.property)) continue;
    const before = actions.slice(0, index);
    const changes = before.filter(a => a.action !== "waitForText");
    if (changes.at(-1)?.action === "reload" || !changes.some(a =>
      a.action !== "reload" && (a.action !== "press" || a.key !== "Tab"))) continue;

    // A submit shortcut can conceal an implementation that only saves on
    // submit. Isolate the original keystrokes when typing alone must persist.
    const [edit, key] = changes;
    if (draft && typing && changes.length === 2 && edit?.action === "fill" && key?.action === "press" &&
        key.key === "Enter" && key.selector === edit.selector && assertion.property === "value" &&
        assertion.selector === edit.selector && assertion.equals === edit.value && edit.value.trim() &&
        before.at(-1) === key) {
      offer({ ...check, actions: [...before.slice(0, -1), ...actions.slice(index)] }, "before-submit",
        "Check whether an edit survives reload without triggering submission");
    }

    // Isolating a field only follows from a request for independent draft
    // recovery. A submitted form, unlike a draft, can require all its inputs.
    const fill = changes.find(a => a.action === "fill" && a.selector === assertion.selector);
    if (draft && assertion.property === "value" && fill?.action === "fill" &&
        fill.value.trim() && fill.value === assertion.equals && changes.every(a => a.action === "fill") &&
        changes.filter(a => a.selector === fill.selector).length === 1) {
      const start = before.findIndex(a => a.action === "fill");
      if (independent && changes.length > 1 && !actions.slice(start).some(a => a.action === "waitForText")) {
        offer({ ...check, actions: [...before.slice(0, start), fill, { action: "reload" }] }, "independent-field",
          "Check whether this draft field survives when the other fields are untouched");
      }
      if (typing && actions.length < 24) {
        const partial = Array.from(fill.value).slice(0, -1).join("");
        if (partial.trim() && partial.trim() !== fill.value.trim()) {
          const at = actions.indexOf(fill);
          offer({ ...check, actions: [...actions.slice(0, at), { ...fill, value: partial }, ...actions.slice(at)] },
            "latest-value", "Check whether the latest edit replaces an earlier partial draft");
        }
      }
    }

    // A named click uses a container. Only replace it when the plan already
    // identifies a keyboard-operated disclosure with a measurable open state.
    if (keyboard && changes.length === 1 && edit?.action === "clickButton" &&
        assertion.property === "expanded" && assertion.equals === "true") {
      for (const related of spec.checks) {
        if (related.kind !== "web" || related.entry !== check.entry) continue;
        const press = related.actions.find(a => a.action === "press" && a.selector === assertion.selector &&
          (a.key === "Enter" || a.key === "Space"));
        if (press) {
          // Measure activation separately. A wait inside a disclosure that
          // never opened would otherwise hide a measurable collapsed state.
          offer({ ...check, actions: [...before.slice(0, before.indexOf(edit)), press] }, "activation",
            "Check whether keyboard activation alone opens the disclosure");
          // Preserve the pre-reload acknowledgement. After reload the
          // disclosure itself supplies a stable true or false reading.
          offer({ ...check, actions: actions.slice(0, index + 1).map(a => a === edit ? press : a) }, "keyboard",
            "Check whether opening the disclosure by keyboard also survives a reload");
        }
      }
    }

    // Only reuse a direct button/toggle locator. A clickButton selector
    // addresses a container. Native checkboxes also use Space instead of Enter.
    if (keyboard && assertion.property !== "checked") {
      const last = changes.at(-1);
      if (last?.action === "click" && ((assertion.property === "expanded" && assertion.selector === last.selector) ||
          /(?:^|[\s>#.-])(?:button|toggle)\b|\[role=["']?button["']?\]/i.test(last.selector))) {
        const at = before.lastIndexOf(last);
        offer({ ...check, actions: actions.map((a, i) => i === at ?
          { action: "press", key: "Enter", selector: last.selector } : a) }, "keyboard",
          "Check whether keyboard activation preserves the same state as a click");
      }
    }

    // A second restoration can expose an implementation that consumes state
    // on first read. Keep the first visible acknowledgement when available.
    const extra: WebCheck["actions"][number][] = [];
    if (assertion.property === "text" && assertion.equals.trim()) {
      extra.push({ action: "waitForText", selector: assertion.selector, value: assertion.equals });
    }
    extra.push({ action: "reload" });
    if (actions.length + extra.length <= 24) {
      offer({ ...check, actions: [...actions, ...extra] }, "second-reload",
        "Check whether the restored result survives another reload without new input");
    }
  }

  // Cover different failure modes before taking a second case of one kind.
  const gaps: Gap[] = [];
  let number = 0;
  for (let round = 0; gaps.length < max; round++) {
    const previous = gaps.length;
    for (const group of byKind.values()) {
      const candidate = group[round];
      if (!candidate) continue;
      do { number++; } while (used.has("explore-" + number));
      const check = { ...candidate.check, id: "explore-" + number, expectation: candidate.reason };
      gaps.push({ ...candidate, check });
      if (gaps.length === max) return gaps;
    }
    if (gaps.length === previous) break;
  }
  return gaps;
}
