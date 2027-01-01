import type { Page } from "playwright";

export const experienceCodes = [
  "page-overflow", "button-clipped", "button-obscured", "button-unnamed",
  "mode-conflict", "button-size", "button-spacing",
] as const;
export type ExperienceCode = typeof experienceCodes[number];
// Only this fixed vocabulary can cross into a managed repair request.
export const experienceAdvice = {
  "page-overflow": "Fit the layout to the viewport without hiding content.",
  "button-clipped": "Keep buttons fully visible inside their containers and reachable when scrolling.",
  "button-obscured": "Keep interactive buttons clear of layers that intercept clicks.",
  "button-unnamed": "Give each button a meaningful accessible name.",
  "mode-conflict": "Change creation headings when entering edit mode and restore them when leaving it.",
  "button-size": "Make phone buttons at least 44 CSS pixels wide and tall.",
  "button-spacing": "Leave at least 8 CSS pixels between phone buttons.",
} as const satisfies Record<ExperienceCode, string>;

export type ExperienceFinding = {
  step: number;
  code: ExperienceCode;
  target: string;
  actual: number;
  expected: number;
};

export class ExperienceLimitError extends Error {
  override name = "ExperienceLimitError";
}

const thresholds = {
  "page-overflow": 0, "button-clipped": 0, "button-obscured": 1, "button-unnamed": 1,
  "mode-conflict": 1, "button-size": 44, "button-spacing": 8,
} as const satisfies Record<ExperienceCode, number>;

export function validateFinding(value: unknown): asserts value is ExperienceFinding {
  const invalid = () => new Error("Invalid experience finding");
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).sort().join() !== "actual,code,expected,step,target") throw invalid();
  const { code, target, step, actual, expected } = value as ExperienceFinding;
  if (!experienceCodes.includes(code) || expected !== thresholds[code] ||
      !Number.isSafeInteger(step) || step < 0 || step > 24 ||
      typeof target !== "string" || (code === "page-overflow" ? target !== "html"
        : !/^html(?: > :nth-child\([1-9]\d{0,8}\)){1,64}$/.test(target)) ||
      !Number.isSafeInteger(actual) || actual < 0 ||
      (expected === 0 ? actual <= 1 : actual >= expected)) throw invalid();
}

// Capture a single rendered state without changing focus, tab order or scroll.
// The role locator delegates accessible name computation to the browser driver.
export async function sampleExperience(page: Page, step: number): Promise<ExperienceFinding[]> {
  const findings = await page.getByRole("button", { name: /^\s*$/ }).evaluateAll((unnamed, { step, thresholds }) => {
    const issues: { node: Element; code: ExperienceCode; actual: number }[] = [];
    const root = document.documentElement;
    const mobile = innerWidth <= 480;
    const visible = (el: Element) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      !el.closest('[inert],[aria-hidden="true"]') && el.getClientRects().length > 0;
    const scope = Array.from(document.querySelectorAll(
      ':modal,[aria-modal="true"]:is([role="dialog"],[role="alertdialog"])')).filter(visible).at(-1) ?? root;
    const report = (node: Element, code: ExperienceCode, actual: number) => {
      issues.push({ node, code, actual });
    };
    const overflow = (document.scrollingElement ?? root).scrollWidth - innerWidth;
    if (overflow > 1) report(root, "page-overflow", overflow);

    // A hover style alone says nothing about visibility. Require a matching
    // hidden state on the same element and property, without moving the mouse.
    const properties = ["display", "visibility", "opacity"] as const;
    type Property = typeof properties[number];
    const hidden: Record<Property, string[]> = { display: [], visibility: [], opacity: [] };
    const hover: { selector: string; property: Property }[] = [];
    const visit = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue;
        if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue;
        if (rule instanceof CSSGroupingRule) visit(rule.cssRules);
        if (!(rule instanceof CSSStyleRule)) continue;
        const selector = rule.selectorText;
        for (const property of properties) {
          const value = rule.style[property];
          if (!value) continue;
          if (["none", "hidden", "collapse", "0"].includes(value)) {
            hidden[property].push(selector.replaceAll(":hover", ":not(*)"));
          } else if (selector.includes(":hover")) hover.push({ selector, property });
        }
      }
    };
    for (const sheet of document.styleSheets) {
      if (sheet.disabled || (sheet.media.length && !matchMedia(sheet.media.mediaText).matches)) continue;
      try { visit(sheet.cssRules); } catch { /* Cross-origin stylesheet. */ }
    }
    const hoverOnly = (el: Element) => hover.some(({ selector, property }) => {
      const subject = el.closest(selector);
      return subject && !subject.matches(selector.replaceAll(":hover", ":not(*)")) &&
        hidden[property].some(base => subject.matches(base));
    });
    const actions = scope.querySelectorAll<HTMLElement>(
      'button,[role="button"],input:is([type="button"],[type="submit"],[type="reset"],[type="image"])');
    const controls = Array.from(actions).filter(el => visible(el) &&
      !el.matches(':disabled,[aria-disabled="true"]') && !hoverOnly(el));
    if (controls.length > 128) return "buttons";

    // Require two independent signs of editing within the same form. A lone
    // "Save" or "Cancel" can also appear when creating an item.
    const label = (el: HTMLElement) => (el instanceof HTMLInputElement ? el.value : el.innerText ?? el.textContent ?? "")
      .replace(/\s+/g, " ").trim().toLowerCase();
    const forms = 'form,[role="form"]';
    for (const form of scope.querySelectorAll(forms)) {
      const labels = controls.filter(el => el.closest(forms) === form).map(label);
      const update = labels.some(s => /^(save (changes|edits)|update( .+)?)$/.test(s));
      const cancel = labels.some(s => /^(cancel( edit(ing)?)?|discard changes)$/.test(s));
      const editing = Array.from(form.querySelectorAll<HTMLElement>('[role="status"],[aria-live]'))
        .some(el => el.closest(forms) === form && visible(el) && /^editing\b/.test(label(el)));
      if (!(update && cancel) && !(editing && (update || labels.includes("save")))) continue;
      const fields = form.querySelectorAll(
        'input:not([type="hidden"],[type="submit"],[type="button"],[type="reset"],[type="image"]),textarea,select,[contenteditable="true"]');
      if (!Array.from(fields).some(el => el.closest(forms) === form && visible(el))) continue;
      const headings = "h1,h2,h3,h4,h5,h6,legend,[role=heading]";
      const heading = form.querySelector(headings) ?? form.previousElementSibling;
      if (!(heading instanceof HTMLElement) || !heading.matches(headings) || !visible(heading)) continue;
      const text = label(heading);
      if (/^(create|add|enter (a |an )?new|new)\b/.test(text) && !/\b(edit|update|or)\b/.test(text)) {
        report(heading, "mode-conflict", 0);
      }
    }

    const targets: { el: HTMLElement; box: DOMRect }[] = [];
    const rootStyle = getComputedStyle(root);
    const viewport = rootStyle.overflow === "visible" && document.body ? getComputedStyle(document.body) : rootStyle;
    const clips = (overflow: string) => overflow === "clip" || overflow === "hidden";
    for (const el of controls) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      let lost = 0, inView = box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
      let fixed = false, scrollXAllowed = false, scrollYAllowed = false;
      for (let p: HTMLElement | null = el; p && p !== root && !fixed; p = p.parentElement) {
        const style = getComputedStyle(p);
        fixed = p.offsetParent === null && style.position === "fixed";
        if (p === el || (p === document.body && rootStyle.overflow === "visible")) continue;
        if (style.overflowX === "visible" && style.overflowY === "visible") continue;
        const rect = p.getBoundingClientRect();
        const left = rect.left + p.clientLeft, top = rect.top + p.clientTop;
        const x = Math.max(0, left - box.left) + Math.max(0, box.right - left - p.clientWidth);
        const y = Math.max(0, top - box.top) + Math.max(0, box.bottom - top - p.clientHeight);
        if (clips(style.overflowX)) lost = Math.max(lost, Math.min(box.width, x));
        if (clips(style.overflowY)) lost = Math.max(lost, Math.min(box.height, y));
        scrollXAllowed ||= ["auto", "scroll"].includes(style.overflowX);
        scrollYAllowed ||= ["auto", "scroll"].includes(style.overflowY);
        if (x > 1 || y > 1) inView = false;
      }
      // Fixed-position controls and overflow locks cannot be recovered by
      // scrolling the document. A nested scroller may still reveal a control.
      if (!scrollXAllowed && (fixed || clips(viewport.overflowX))) {
        lost = Math.max(lost, Math.min(box.width, Math.max(0, -box.left) + Math.max(0, box.right - innerWidth)));
      }
      if (!scrollYAllowed && (fixed || clips(viewport.overflowY))) {
        lost = Math.max(lost, Math.min(box.height, Math.max(0, -box.top) + Math.max(0, box.bottom - innerHeight)));
      }
      if (Math.floor(lost) > 1) report(el, "button-clipped", Math.floor(lost));
      // A normal scroll may reveal controls outside the visible area. Only
      // attribute blocking to a cover when the entire button should be reachable.
      const probes = [0.2, 0.5, 0.8];
      if (inView && !probes.some(x => probes.some(y =>
        el.contains(document.elementFromPoint(box.left + box.width * x, box.top + box.height * y))))) {
        report(el, "button-obscured", 0);
      }
      if (unnamed.includes(el)) report(el, "button-unnamed", 0);
      if (mobile) targets.push({ el, box });
    }
    for (const [i, { el, box: a }] of targets.entries()) {
      const size = Math.floor(Math.min(a.width, a.height));
      if (size < thresholds["button-size"]) report(el, "button-size", size);
      const gap = Math.floor(Math.min(...targets.slice(i + 1).map(({ box: b }) =>
        Math.max(0, a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom))));
      if (gap < thresholds["button-spacing"]) report(el, "button-spacing", gap);
    }
    const result: ExperienceFinding[] = [];
    for (const { node, code, actual } of issues) {
      const path: number[] = [];
      for (let el = node; el.parentElement; el = el.parentElement) {
        if (path.length === 64) return "depth";
        path.unshift(Array.prototype.indexOf.call(el.parentElement.children, el) + 1);
      }
      const target = "html" + path.map(n => " > :nth-child(" + n + ")").join("");
      result.push({ step, code, target, actual, expected: thresholds[code] });
    }
    return result;
  }, { step, thresholds });
  // Playwright serializes page exceptions. Construct typed limits on the host
  // and keep actual page or driver errors distinct.
  if (findings === "buttons") throw new ExperienceLimitError("Experience review exceeds the button limit (128)");
  if (findings === "depth") throw new ExperienceLimitError("Experience target exceeds nesting limit (64)");
  for (const finding of findings) validateFinding(finding);
  return findings;
}
