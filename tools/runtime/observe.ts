import type { Plan } from "@hecue/contracts";
import { observeProject, type ReplaySampling } from "../project/observe.ts";
import { launchObserver } from "../web/context.ts";
import { scenario } from "./plans.ts";

export async function collect(plan: Plan, work: string, output: string, buildId: string, signal: AbortSignal, replay?: ReplaySampling, original?: string) {
  if (plan.project) return observeProject(plan, work, output, buildId, signal, false, replay, original);
  const browser = await launchObserver();
  const abort = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", abort);
  try {
    signal.throwIfAborted();
    if ("chromium-" + browser.version() !== plan.environmentId) throw new Error("Browser version drift");
    const results = await scenario(plan.projectId).observe(browser, work, output, buildId);
    return results.map(item => ({ ...item, reviewerId: "browser" }));
  } finally {
    signal.removeEventListener("abort", abort);
    await browser.close();
  }
}
