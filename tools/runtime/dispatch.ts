import { canRestore, restoreMissing } from "./remeasure.ts";
import { effectCoverage } from "../project/effects.ts";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { selection, type Selection } from "../actions.ts";
import { gaps } from "../project/gaps.ts";
import { eligible } from "./deliver.ts";
import type { History } from "./journal.ts";
import { evidenceFiles, outcomes } from "./outcomes.ts";
import { report } from "./report.ts";
import { executeManaged, managedWriter, perform } from "./run.ts";
import { schedule, stalledAdvice } from "./schedule.ts";

function options(args: string[]) {
  const seen = new Set<string>();
  const { values, tokens } = parseArgs({ args, tokens: true, options: {
    action: { type: "string" }, run: { type: "boolean" }, proposal: { type: "string" },
  } });
  for (const token of tokens) {
    if (token.kind !== "option" || seen.has(token.name)) throw new Error("Use each dispatch option once");
    seen.add(token.name);
  }
  const action = selection(values.action ?? "auto");
  if (values.run && !["auto", "plan", "verify", "repair"].includes(action)) {
    throw new Error("This action is read-only in dispatch. Challenge and delivery require separate approval.");
  }
  if (values.proposal !== undefined && (!values.proposal.trim() || !values.run ||
      (action !== "repair" && action !== "auto"))) throw new Error("A proposal requires an authorized repair");
  return { action, run: !!values.run, proposal: values.proposal };
}

type Decision = ReturnType<typeof schedule>;
function allowed(action: Selection, step: Decision["step"]) {
  if (step === "stop") return false;
  if (action === "auto") return true;
  if (action === "plan") return step === "design" || step === "challenge";
  if (action === "repair") return step === "candidate";
  return action === "verify" && step === "baseline";
}

// The caller chooses a scope, never an operation ID or a writer. Explicit
// verification cannot turn into editing, even when the baseline is known bad.
async function run(root: string, history: History, action: Selection, proposal?: string) {
  const { plan } = history.state;
  const decision = schedule(root, history.state);
  if (action === "auto" && !proposal && decision.reason === "missing-evidence") return restoreMissing(root, history);
  if (!allowed(action, decision.step)) return history;
  if (plan.modelLimit) {
    if (action === "auto" || action === "plan") return executeManaged(root, history, action === "plan");
    return perform(root, history, managedWriter(plan));
  }
  if (decision.step === "baseline") {
    history = await perform(root, history);
    if (action === "verify" || schedule(root, history.state).step !== "candidate") return history;
  }
  if (plan.writerId === "fixture-writer") return perform(root, history);
  if (!proposal) return history;
  return perform(root, history, { kind: "handoff", directory: resolve(proposal) });
}

export async function dispatch(root: string, initial: History, args: string[]) {
  const { action, run: execute, proposal } = options(args);
  if (proposal && initial.state.plan.writerId !== "handoff-writer") throw new Error("This task does not accept proposals");
  const history = execute ? await run(root, initial, action, proposal) : initial;
  const data = report(root, history);
  const { plan, meter } = data;
  const decision = schedule(root, history.state);
  const handoff = decision.step === "candidate" && plan.writerId === "handoff-writer";
  const attempts = data.attempts.slice(initial.state.attempts.length).map(({ id, kind }) => ({ id, kind }));
  const canContinue = allowed(action, decision.step);
  const measured = (history.state.remeasurements?.length ?? 0) > (initial.state.remeasurements?.length ?? 0);
  const effect = !execute ? "preview" : measured ? history.state.remeasurements!.at(-1)!.matched ? "remeasured" : "stopped" : attempts.length ? "advanced" : decision.step === "stop" ? "stopped"
    : !canContinue ? "outside-selection" : "needs-proposal";
  const common = {
    action, effect, attempts, digest: data.digest, outcome: outcomes(data),
    ...(measured && { remeasurement: history.state.remeasurements!.at(-1) }),
    ...(plan.project?.requires && { coverage: effectCoverage(plan) }),
    ...(meter && { usage: { calls: meter.calls, limit: meter.limit.maxCalls, complete: meter.usageComplete,
      ...(meter.allocation && { allocation: meter.allocation }),
      totalTokens: meter.totalTokens, budget: meter.limit, recipient: meter.recipient, inputs: meter.inputs,
      ...(plan.outcomeReview && { writer: plan.outcomeReview.writer, reviewer: plan.outcomeReview.reviewer }) } }),
  };
  const scope = { files: plan.project?.files ?? plan.writable, writable: plan.writable,
    shared: meter ? plan.project?.share ?? plan.writable : [] };
  if (action === "scan") return { ...common, scope, entries: plan.intent?.entries ?? [] };
  if (action === "evidence") return { ...common, missing: data.builds.flatMap(b => b.missing),
    evidence: evidenceFiles(data), next: data.builds.length
      ? "Trace each claim to the eligible files relative to this task directory. Report missing proof."
      : "No build has been measured. Only the plan is available." };
  if (action === "gaps") return { ...common, suggestions: gaps(plan), advisoryOnly: true };
  if (action === "challenge") return { ...common, frozen: !!plan.project?.checks.length &&
    (!plan.intent || plan.intent.stage === "locked"), requires: "A trusted reference, a known defect and a fresh directory." };
  if (action === "deliver") {
    try { eligible(root, history, data); }
    catch (error) { return { ...common, ready: false, reason: (error as Error).message }; }
    return { ...common, ready: true, requires: "Separate permission to export and rerun in a new directory." };
  }
  const restore = action === "auto" && decision.reason === "missing-evidence" && canRestore(root, history.state);
  const recovery = restore ? "remeasure"
    : history.state.counterexample ? "counterexample"
    : history.state.controlDiscrepancy && data.builds.at(-1)?.quality?.judgment?.uncertain ? "inconclusive"
    : history.state.controlDiscrepancy ? "review-criteria"
    : decision.step === "judge" && data.builds.at(-1)?.preliminary ? "reassess"
    : decision.step === "candidate" ? "repair"
    : decision.reason === "missing-evidence" ? "inspect-evidence"
    : undefined;
  const next = restore ? "Use automatic dispatch to remeasure missing evidence on the same build without editing."
    : decision.reason === "allocation-limit" ? "Insufficient internal allocation for the next operation and any required review."
    : action !== "auto" && !canContinue
    ? "Stop here. Report the current result and any work outside this selection."
    : decision.reason === "repeated-action" ? stalledAdvice
    : decision.reason === "grant-time" ? "Insufficient grant time. Review permissions before renewing."
    : decision.reason === "task-time" ? "No execution time remains outside the reserve."
    : decision.reason === "call-limit" ? "Insufficient calls for the next operation and any required review."
    : handoff && canContinue ? "Prepare a separate proposal for the measured failure. Supply it with --proposal."
    : data.next;
  const boundary = action === "plan" ? "Planning and coverage only. Stop before measurement."
    : action === "verify" ? "At most the baseline. No model calls or edits."
    : action === "repair" ? "One repair and its local checks. No further edits or independent model review."
    : meter ? "Continue approved planning, measurement, edits and review until stopped or the budget is spent."
    : plan.writerId === "fixture-writer" ? "Measure the original and apply at most one predefined repair."
    : "Measure the original and check at most one supplied proposal.";
  return { ...common, decision, next, boundary,
    ...(recovery && { recovery }), mayRunWithinSelection: restore || (canContinue && !handoff),
    ...(handoff && canContinue && { needsProposal: true, writable: plan.writable }),
    scope, ...(action === "plan" || (action === "auto" && decision.reason === "approval") ?
      { criteria: plan.criteria.map(c => ({ id: c.id, expectation: c.expectation })) } : {}),
    ...(action === "auto" && { suggestions: gaps(plan) }),
  };
}
