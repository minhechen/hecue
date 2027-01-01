import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import type { Page } from "playwright";
import type { Plan } from "@hecue/contracts";
import { counterexamples, type Check } from "./counterexamples.ts";
import { ExperienceLimitError, sampleExperience, validateFinding, type ExperienceFinding } from "./experience.ts";
import { judgeWeb, unavailableDownload, type WebReading } from "./browser.ts";
import { judgeModule, judgeNode, type ModuleReading, type NodeReading } from "./node.ts";
import { judgeService, serviceOutcome, type ServiceReading } from "./service.ts";

// Call the typed observer's judge first. A crash, missing assertion target,
// or server error does not establish that a criterion distinguishes outcomes.
export function isConclusive(check: Check, reading: unknown) {
  switch (check.kind) {
    case "web": {
      const r = reading as WebReading;
      return (!r.failure || r.visiblePeers !== undefined || (r.failure === "action" && r.acknowledgement !== undefined)) &&
        !r.errors && !r.blockedRequests && !unavailableDownload(check, r);
    }
    case "module": return "result" in (reading as ModuleReading);
    case "service": {
      const r = reading as ServiceReading;
      return (!check.ui || (!r.ui?.issue && !r.ui?.blockedRequests && !r.ui?.errors &&
        serviceOutcome(check, reading) !== "unavailable")) && r.responses.every(response => response.status < 500);
    }
    case "node": {
      const r = reading as NodeReading;
      return r.exitCode === 0 || (check.exitCode === r.exitCode && check.stderr === r.stderr);
    }
  }
}

export function matches(check: Check, reading: unknown) {
  switch (check.kind) {
    case "web": return judgeWeb(check, reading);
    case "node": return judgeNode(check, reading);
    case "module": return judgeModule(check, reading);
    case "service": return judgeService(check, reading);
  }
}

export type ReplayTarget = Pick<ExperienceFinding, "step" | "code" | "target">;
export type Visit = (page: Page, step: number) => Promise<void>;
type Read = (check: Check, screenshot?: string, visit?: Visit) => Promise<unknown>;
type ReviewRecord = {
  repeat: unknown;
  trials: { kind: string; reading: unknown }[];
  findings: ExperienceFinding[];
  steps: number[];
  screenshotStep: number | null;
};

function representative(findings: ExperienceFinding[]) {
  const counts = new Map<number, Set<string>>();
  for (const { step, code } of findings) {
    if (!counts.has(step)) counts.set(step, new Set());
    counts.get(step)!.add(code);
  }
  return [...counts].sort((a, b) => b[1].size - a[1].size)[0]?.[0] ?? null;
}

// Preserve the functional observation on bounded probe failures. Loss of
// isolation, unconfirmed cleanup, cancellation and source drift still abort.
async function probe(read: Read, check: Check, signal: AbortSignal, visit?: Visit) {
  signal.throwIfAborted();
  try {
    const reading = await read(check, undefined, visit);
    signal.throwIfAborted();
    matches(check, reading);
    if (check.kind === "node" && !isConclusive(check, reading)) {
      // A stack trace can include private, per-run paths.
      return { abnormalExit: (reading as NodeReading).exitCode };
    }
    return reading;
  } catch (error) {
    signal.throwIfAborted();
    if (visit && error instanceof ExperienceLimitError) return { unavailable: "experience-limit" };
    if (check.kind !== "web" && error instanceof Error &&
        ["Host timed out", "Host output exceeds limit"].includes(error.message)) {
      return { unavailable: "process-limit" };
    }
    if (check.kind === "service" && error instanceof Error &&
        (error.name === "AbortError" || error.name === "TimeoutError" ||
          error.message === "Service exited before verification completed")) {
      return { unavailable: "service-stopped" };
    }
    throw error;
  }
}

function unavailable(check: Check, reading: unknown, repeat = false) {
  if (!reading || typeof reading !== "object") return false;
  if ("abnormalExit" in reading) {
    const code = reading.abnormalExit;
    ensure(check.kind === "node" && Object.keys(reading).length === 1 &&
      typeof code === "number" && Number.isInteger(code) && code > 0 && code <= 255);
    return true;
  }
  if (!("unavailable" in reading)) return false;
  ensure(Object.keys(reading).length === 1 && (
    (repeat && check.kind === "web" && reading.unavailable === "experience-limit") ||
    (check.kind !== "web" && reading.unavailable === "process-limit") ||
    (check.kind === "service" && reading.unavailable === "service-stopped")));
  return true;
}

// Sampling must never give the original sequence more time before a reload.
export async function measureQuality(check: Check, read: Read, screenshot: string, signal: AbortSignal,
                                     targets: readonly ReplayTarget[] = []) {
  const data: ReviewRecord = { repeat: null, trials: [], findings: [], steps: [], screenshotStep: null };
  const visit: Visit = async (page, step) => {
    let first = await sampleExperience(page, step);
    data.steps.push(step);
    const prior = targets.filter(t => t.step === step);
    if (!first.length && !prior.length) return;
    await delay(80, undefined, { signal });
    let second = await sampleExperience(page, step);
    // Only one example per issue type is retained. Asynchronous insertion can
    // reorder controls. Remeasure the same target when it still exists.
    const sameTarget = (f: ExperienceFinding, t: ReplayTarget) => f.code === t.code && f.target === t.target;
    if (prior.some(t => !first.some(f => sameTarget(f, t)) && second.some(f => sameTarget(f, t)))) {
      first = second;
      await delay(80, undefined, { signal });
      second = await sampleExperience(page, step);
    }
    const stable = first.filter(f => second.some(item => isDeepStrictEqual(f, item)));
    for (const code of new Set(stable.map(f => f.code))) {
      const target = prior.find(t => t.code === code);
      const selected = target && stable.find(f => sameTarget(f, target));
      data.findings.push(selected ?? stable.find(f => f.code === code)!);
    }
    if (representative(data.findings) === step) {
      await page.screenshot({ path: screenshot, type: "png", timeout: 5000 });
      data.screenshotStep = step;
    }
  };
  data.repeat = await probe(read, check, signal, check.kind === "web" ? visit : undefined);
  if (!unavailable(check, data.repeat, true) && matches(check, data.repeat)) {
    for (const { kind, trial } of counterexamples(check)) {
      data.trials.push({ kind, reading: await probe(read, trial, signal) });
    }
  }
  return data;
}

function ensure(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid project review evidence");
}

// Derive decisions again on replay. Never accept a stored score or a
// writer-supplied selector, assertion or replacement stimulus for a trial.
export function reviewCheck(check: Check, passed: boolean, record: unknown) {
  const base = { id: check.id, ...(check.kind === "web" && { width: check.width }) };
  if (!passed) {
    ensure(record === undefined);
    return { ...base, sensitivity: "deferred", trials: [], findings: [], steps: [], screenshotStep: null };
  }
  ensure(record && typeof record === "object" &&
    Object.keys(record).sort().join() === "findings,repeat,screenshotStep,steps,trials");
  const { repeat, trials, findings, steps, screenshotStep } = record as ReviewRecord;
  const limited = unavailable(check, repeat, true);
  const stable = !limited && matches(check, repeat);
  const probes = stable ? counterexamples(check) : [];
  ensure(Array.isArray(trials) && trials.length === probes.length && Array.isArray(findings) && Array.isArray(steps));
  const samples = check.kind === "web" ? check.actions.length + 1 : 0;
  ensure(steps.length <= samples && (!stable || steps.length === samples) && steps.every((n, i) => n === i));
  const seen = new Set<string>();
  for (const finding of findings) {
    validateFinding(finding);
    const key = finding.step + ":" + finding.code;
    ensure(steps.includes(finding.step) && !seen.has(key));
    seen.add(key);
  }
  ensure(screenshotStep === representative(findings));
  const results = probes.map(({ kind, trial }, i) => {
    const item = trials[i];
    if (item && item.kind !== kind) {
      throw new Error("Invalid project review evidence for " + check.id +
        ". The recorded probe differs from the current rule. Check the evidence and replay with the original Hecue build.");
    }
    ensure(item && Object.keys(item).sort().join() === "kind,reading");
    if (unavailable(trial, item.reading)) return { kind, outcome: "inconclusive" };
    const same = matches(trial, item.reading);
    const outcome = !isConclusive(trial, item.reading) ? "inconclusive" : same ? "survived" : "detected";
    return { kind, outcome };
  });
  const sensitivity = limited ? "unavailable" : !stable ? "unstable" : !results.length ? "unprobed" :
    // A different initial value cannot prove that Save mattered if the preview already matched.
    check.kind === "web" && results[0]!.outcome === "survived" ? "weak" :
    results.some(t => t.outcome === "detected") ? "sensitive" :
    results.some(t => t.outcome === "survived") ? "weak" : "inconclusive";
  return { ...base, sensitivity, trials: results, findings, steps, screenshotStep };
}

export type CheckReview = ReturnType<typeof reviewCheck>;

export function qualitySummary(plan: Plan, cases: CheckReview[]) {
  const targets = cases.filter((_, i) => !plan.intent || plan.intent.categories[i] === "target");
  const needsReview = cases.filter(c => ["unstable", "unavailable"].includes(c.sensitivity) ||
    (targets.includes(c) && c.sensitivity !== "sensitive" && c.sensitivity !== "deferred"));
  const complete = cases.length === plan.project!.checks.length && !cases.some(c => c.sensitivity === "deferred");
  const acceptance = needsReview.length ? "review" : !complete ? "deferred" : "sensitive";
  const findings = cases.flatMap(c => c.findings);
  const experience = !cases.some(c => c.width) ? "not-applicable" : findings.length ? "review" :
    cases.some(c => c.width && ["unavailable", "unstable", "deferred"].includes(c.sensitivity)) ? "incomplete" : "clear";
  const other = cases.filter(c => !targets.includes(c) &&
    ["weak", "unprobed", "inconclusive"].includes(c.sensitivity)).map(c => c.id);
  return { policy: plan.reviewPolicy!, experience, acceptance, needsReview: needsReview.map(c => c.id),
    ...(plan.intent && { otherUnconfirmed: other }), cases };
}

export function reviewGates(plan: Plan, cases: CheckReview[]) {
  if (plan.reviewPolicy !== "strict-v1") return [];
  const summary = qualitySummary(plan, cases);
  // Defer a positive review until the product works. A known weak target can stop edits immediately.
  if (summary.acceptance === "deferred") return [];
  return plan.criteria.slice(plan.project!.checks.length + Number(!!plan.project!.build))
    .filter(rule => rule.method === "artifact" && !(plan.project!.requires && rule.id === "direct-evidence"))
    .filter(rule => rule.id !== "experience-review" || ["review", "clear"].includes(summary.experience))
    .map(rule => {
      const experience = rule.id === "experience-review";
      const passed = experience ? summary.experience === "clear" : summary.acceptance === "sensitive";
      const detail = experience ? (passed ? "No stable issues in the sampled states." :
        "Inspect the sampled states and review screenshots.") :
        (passed ? (plan.intent ? "The target checks distinguished changed inputs. Inspect the other cases individually."
          : "The required checks distinguished changed inputs.") : "Checks need review: " + summary.needsReview.join(", ") + ".");
      return { criterionId: rule.id, outcome: passed ? "met" : "violated", detail,
        reviewerId: rule.reviewerIds[0]!, reading: experience
          ? cases.filter(c => c.width).map(({ id, findings, steps }) => ({ id, findings, steps }))
          : cases.map(({ id, sensitivity, trials }) => ({ id, sensitivity, trials })) };
    });
}
