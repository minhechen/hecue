import { needsJudgment, planningStep, totals, type State } from "@hecue/kernel";
import { checkReceipt } from "./evidence.ts";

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
  }
  if (limit && model) {
    if (limit.hardLimitMicros !== undefined) return stop("currency-limit");
    if (limit.maxTokens !== undefined && accounting.totalTokens >= limit.maxTokens) return stop("token-limit");
    const required = step === "candidate" && plan.outcomeReview ? 2 : 1;
    if (accounting.calls + required > limit.maxCalls) return stop("call-limit");
  }
  return { step, reason: "ready" } as const;
}
