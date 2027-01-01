import { canFund, needsJudgment, planningStep, totals, type State } from "@hecue/kernel";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkReceipt } from "./evidence.ts";

export const stalledAdvice = "Two consecutive changes stopped at the same browser action. Check the control and the frozen interaction before authorizing more edits.";

// Only an identical, isolated action failure on two measured edits can
// trigger this stop. A different failure or a changed reading is progress.
export function blockedAction(root: string, state: Pick<State, "receipts" | "plan">) {
  const pair = state.receipts.slice(-2);
  if (pair.length !== 2 || !state.plan.recheck) return false;
  const signatures = pair.map(receipt => {
    if (!receipt.patch) return;
    const failures = receipt.review.evidence.filter(e => e.outcome !== "met");
    const failed = failures[0];
    if (failures.length !== 1 || failed?.outcome !== "violated" || failed.method !== "artifact") return;
    const check = state.plan.project?.checks.find(c => c.id === failed.criterionId);
    if (check?.kind !== "web") return;
    const file = receipt.review.task.attemptId + "/evidence/" + check.id + ".json";
    if (!receipt.artifacts.some(a => a.file === file && a.sourceId === failed.sourceId)) return;
    const { reading } = JSON.parse(readFileSync(join(root, file), "utf8"));
    if (reading?.failure === "action" && !reading.errors && !reading.blockedRequests &&
        check.actions[reading.completed]?.action === "click") return JSON.stringify([check.id, reading]);
  });
  return !!signatures[0] && signatures[0] === signatures[1];
}

// Both the unattended loop and a read-only preview use the same admission rules.
// The journal still checks every actual transition against the current grant.
export function schedule(root: string, state: State, now = Date.now()) {
  const { plan, grant, phase, active, receipts, charges, builds, spentMs } = state;
  const limit = plan.modelLimit;
  const stop = (reason: string) => ({ step: "stop", reason } as const);
  if (active) return stop("active");
  if (phase === "canceled") return stop("canceled");
  if (state.controlDiscrepancy) return stop("review");
  if (state.suspended) return stop("suspended");
  const measured = receipts.map(receipt => checkReceipt(root, receipt, plan.inputDigest));
  if (measured.some(item => item.missing.length)) return stop("missing-evidence");
  const accounting = totals(charges);
  if (!accounting.usageComplete) return stop("unresolved-usage");
  if (phase === "finished") return stop("finished");
  if (phase === "waiting") return stop("waiting");
  if (phase !== "ready" || !grant || (limit && !grant.model)) return stop("approval");
  const step = planningStep(plan) ?? (needsJudgment(state) ? "judge" : receipts.length ? "candidate" : "baseline");
  const model = limit && step !== "baseline";
  const minimum = model ? 10000 : 0;
  if (grant.expires - now <= minimum) return stop("grant-time");
  if (plan.budget.totalMs - spentMs - plan.budget.reserveMs <= minimum) return stop("task-time");
  if (step === "candidate") {
    if (measured.at(-1)?.status !== "failed") return stop("review");
    if (builds >= plan.budget.maxBuilds) return stop("build-limit");
    if (blockedAction(root, state)) return stop("repeated-action");
  }
  if (limit && model) {
    if (limit.hardLimitMicros !== undefined) return stop("currency-limit");
    if (!canFund(state, step)) return stop("allocation-limit");
    if (limit.maxTokens !== undefined && accounting.totalTokens >= limit.maxTokens) return stop("token-limit");
    const required = step === "candidate" && plan.outcomeReview ? 2 : 1;
    if (accounting.calls + required > limit.maxCalls) return stop("call-limit");
  }
  return { step, reason: "ready" } as const;
}
