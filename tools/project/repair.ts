import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plan, ProjectSpec } from "@hecue/contracts";
import type { Receipt } from "@hecue/kernel";
import { resolveReference } from "./reference.ts";
import type { Judgment } from "./judgment.ts";
import type { WebReading } from "./browser.ts";
import { describe, sha } from "../runtime/evidence.ts";

// A reviewer can select an instruction, never author one.
export const remedies = {
  none: "No additional repair.",
  state: "Distinguish the current state in the visual and accessible UI.",
  feedback: "Acknowledge the actual effect in view and clear stale messages.",
  discovery: "Keep actions visible at the point of need, including empty and filtered views. Check hidden ancestors.",
  keyboard: "Preserve ordinary Enter, Tab, blur and focus order. Check disabled controls, global handlers and keyboard submission in replacement editors.",
  reach: "Check clipping, overlap, opacity and hidden ancestors. Make the actual control visible and reachable. An opaque label alone may conceal a transparent control.",
  spacing: "Increase usable hit area and separation without horizontal scrolling.",
  wrap: "Wrap long content and grow editors to show full values. Preserve original submission behavior.",
  flow: "Remove extra steps and preserve context on completion.",
  persistence: "Persist committed state before navigation. Restore before rendering and preserve unaffected fields.",
  identity: "Use stable identities across edits, reload and deletion. Keep distinct records with equal labels independent.",
  ordering: "Preserve relative order of ties and unaffected items. Check insertion positions after removals.",
  defaults: "Isolate new behavior behind its intended condition. Preserve established defaults.",
  transform: "Check representation boundaries and transformation order. Preserve untouched parts and literal delimiters.",
  mutation: "Work on a copy. Do not modify caller-owned objects, nested values or options.",
  recovery: "Check how recovery is consumed. Preserve later work and invalidate stale recovery state.",
  behavior: "Trace the relevant state transition. Correct the underlying update and read paths together.",
} as const;

type Check = ProjectSpec["checks"][number];
type Cause = keyof typeof remedies;
type Signal = { symptom: string; cause: Cause; context?: string };

function webSignal(check: Extract<Check, { kind: "web" }>, reading: WebReading): Signal {
  const { actions, assertion } = check;
  const step = reading.failure === "action" ? actions[reading.completed] : undefined;
  const prior = actions.slice(0, reading.completed).filter(a => a.action !== "waitForText").at(-1);
  const recent = prior?.action;
  const context = (check.width <= 480 ? "narrow" : check.width >= 1024 ? "wide" : "intermediate") +
    (recent ? " after " + recent : " on entry");
  if (reading.errors || reading.blockedRequests) return { context, symptom: "page error or blocked resource", cause: "behavior" };
  if (reading.buttonDisabled) return { context, symptom: "named action disabled", cause: "discovery" };
  if (reading.failure === "entry") return { context, symptom: "page unavailable", cause: "behavior" };
  if (reading.failure === "assertion") {
    const state = reading.targetState ?? "unconfirmed";
    const control = assertion.property === "checked" ? "checkbox or radio" : assertion.property + " target";
    return { context, symptom: control + " visibility " + state,
      cause: state === "multiple" ? "identity" : state === "missing" ? "discovery" : "reach" };
  }
  if (step && step.action !== "waitForText") {
    const named = step.action === "clickButton" || step.action === "pressButton";
    return { context, symptom: named ? "named action unavailable" : "interaction failed",
      cause: named ? "discovery" : step.action === "press" ? "keyboard" : "reach" };
  }
  if (reading.download && !reading.failure && reading.actual === assertion.equals) {
    const capture = reading.download;
    if (capture.count !== 1) return { context, cause: "behavior", symptom: capture.count ? "multiple saves" : "no save" };
    if (capture.early || capture.beforeRetry) return { context, cause: "recovery", symptom: "download or retry mismatch" };
    return { context, cause: "transform", symptom: "saved name or bytes differ" };
  }
  const symptom = step ? "missing acknowledgement" :
    assertion.property === "fits" ? "overflow" : "wrong " + assertion.property + " state";
  const cause: Cause = recent === "reload" || recent === "reopen" ? "persistence" :
    recent === "pressButton" || recent === "press" || assertion.property === "focused" ? "keyboard" :
    assertion.property === "touchTargets" ? "spacing" : assertion.property === "fits" ? "wrap" :
    assertion.property === "expanded" || assertion.property === "checked" ? "state" :
    recent === "clickButton" ? "recovery" : step ? "feedback" : "behavior";
  return { context, symptom, cause };
}

function classify(check: Check, reading: Record<string, unknown>): Signal {
  if (check.kind === "web") return webSignal(check, reading as WebReading);
  if (check.kind === "module") {
    if (check.preserveArguments && reading.argumentsUnchanged === false) return { cause: "mutation", symptom: "arguments changed" };
    if ("failure" in reading) return { cause: "behavior", symptom: "export failed to return a JSON value" };
    const expected: unknown = JSON.parse(check.result);
    const actual: unknown = JSON.parse(String(reading.result));
    if (typeof expected === "string" && typeof actual === "string") {
      if (actual.length === expected.length && [...actual].sort().join("") === [...expected].sort().join("")) {
        return { symptom: "same characters in a different sequence", cause: "ordering" };
      }
      return { symptom: actual.length < expected.length ? "output shortened" :
        actual.length > expected.length ? "output lengthened" : "content changed", cause: "transform" };
    }
    return { symptom: typeof expected === typeof actual ? "different returned value" : "different return type", cause: "behavior" };
  }
  if (check.kind === "service") {
    const restart = check.requests.some(r => r.restart);
    return { symptom: restart ? "response or stored state differs across restart" : "response mismatch",
      cause: restart ? "persistence" : "behavior" };
  }
  return { symptom: reading.exitCode !== check.exitCode ? "unexpected process exit" : "output stream mismatch", cause: "behavior" };
}

function measurement(root: string, receipt: Receipt, check: Check, plan: Plan) {
  const id = receipt.review.task.attemptId;
  const path = id + "/evidence/" + check.id + ".json";
  const bound = receipt.artifacts.find(a => a.file === path && a.sourceId === id + "." + check.id);
  if (!bound || describe(root, path).sha256 !== bound.sha256) throw new Error("Unbound failure reading");
  const bytes = readFileSync(join(root, path));
  if (sha(bytes) !== bound.sha256) throw new Error("Failure reading changed");
  const { reading, reference } = JSON.parse(bytes.toString("utf8"));
  return classify(check.kind === "module" ? resolveReference(check, reference, plan.inputDigest) : check, reading);
}

// Only bounded classifications derived from verified sources go to the writer.
// Re-evaluate changes relative to the preceding complete build on every attempt.
export function repairBrief(root: string, plan: Plan, receipts: readonly Receipt[], judgment?: Judgment,
                            priorJudgment?: Judgment) {
  if (!plan.outcomeReview?.guidance || !plan.project || !receipts.length) return;
  const latest = receipts.at(-1)!;
  const before = receipts.at(-2);
  const previous = new Map(before?.review.evidence.map(e => [e.criterionId, e.outcome]));
  if (priorJudgment && (priorJudgment.uncertain || !receipts.slice(0, -1).some(r =>
    r.manifest === priorJudgment.buildId && r.review.task.attemptId === priorJudgment.attemptId))) {
    throw new Error("Unbound previous decision");
  }
  const items = new Map<string, Signal & { change: string }>();
  const add = (item: Signal, change: string) => {
    const entry = { ...item, change };
    items.set(JSON.stringify(entry), entry);
  };
  let restored = 0;
  for (const e of latest.review.evidence) {
    const prior = previous.get(e.criterionId);
    if (e.outcome === "met") {
      if (prior === "violated") restored++;
      continue;
    }
    const change = prior === "met" ? "regression" : prior ? "persisting" : "observed";
    const check = plan.project.checks.find(c => c.id === e.criterionId);
    if (check) add(measurement(root, latest, check, plan), change);
    else if (e.criterionId === "compile") add({ symptom: "compilation failed", cause: "behavior" }, change);
    else if (e.criterionId === "outcome-review") {
      if (!judgment || judgment.uncertain || judgment.attemptId !== latest.review.task.attemptId ||
          judgment.buildId !== latest.manifest) throw new Error("Unbound repair decision");
      for (const [index, f] of judgment.findings.entries()) {
        const past = priorJudgment?.findings[index];
        if (past && past.question !== f.question) throw new Error("Review questions changed");
        if (f.finding !== "violated") continue;
        if (!f.remedy || f.remedy === "none" || !Object.hasOwn(remedies, f.remedy)) throw new Error("Invalid repair classification");
        const context = new Set<string>();
        for (const c of plan.project.checks) {
          if (!f.evidence.includes(c.id)) continue;
          context.add(c.kind === "web" ? c.width <= 480 ? "narrow" : "wide" : c.kind);
        }
        // The aggregate outcome can fail twice for completely different reasons.
        const delta = past?.finding === "met" ? "regression" :
          past?.finding === "violated" && past.remedy === f.remedy ? "persisting" : "observed";
        add({ symptom: f.focus, cause: f.remedy, context: [...context].join(" / ") }, delta);
      }
    }
  }
  const signals = [...items.values()].sort((a, b) => Number(b.change === "regression") - Number(a.change === "regression"));
  const strategy = signals.some(s => s.change === "regression") ? "Restore lost behavior first. Keep newly working paths intact." :
    signals.some(s => s.change === "persisting") ? "The previous repair left a failure. Revisit the mechanism and use a different approach." :
      "Address the measured failures with a scoped change. Preserve all working behavior.";
  return { strategy, restored, signals: signals.slice(0, 10),
    actions: [...new Set(signals.map(s => remedies[s.cause]))] };
}
