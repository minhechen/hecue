import type { Locator } from "playwright";

// Some styled checkboxes and radios place the actual input under their
// pointer-transparent label. Click only where the user's pointer would land.
export async function clickWithNativeLabel(target: Locator) {
  const label = await target.elementHandle();
  if (!label) throw new Error("Unavailable click target");
  const proxy = await label.evaluateHandle(el => {
    if (!(el instanceof HTMLLabelElement) || getComputedStyle(el).pointerEvents !== "none") return null;
    const input = el.control;
    return input instanceof HTMLInputElement && ["checkbox", "radio"].includes(input.type) ? input : null;
  });
  try {
    const input = proxy.asElement();
    if (!input) return await target.click();
    await label.scrollIntoViewIfNeeded();
    // Re-resolve the strict selector and check both identities again after
    // Playwright's actionability trial. Never retry an actual click.
    const point = () => target.evaluate((el, pinned) => {
      const control = pinned.input;
      if (el !== pinned.label || !(el instanceof HTMLLabelElement) || el.control !== control ||
          !["checkbox", "radio"].includes(control.type) || !control.matches(":enabled") ||
          getComputedStyle(el).pointerEvents !== "none" || el.closest("[hidden],[inert]") ||
          !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
      const box = el.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      if (box.width < 1 || box.height < 1 || document.elementFromPoint(x, y) !== control) return null;
      const bounds = control.getBoundingClientRect();
      return { x: x - bounds.left - control.clientLeft, y: y - bounds.top - control.clientTop };
    }, { label, input });
    const position = await point();
    if (!position) throw new Error("Unavailable label control");
    await input.click({ position, trial: true });
    const final = await point();
    if (!final || position.x !== final.x || position.y !== final.y) throw new Error("Label control changed");
    await input.click({ position });
  } finally {
    await proxy.dispose();
    await label.dispose();
  }
}
