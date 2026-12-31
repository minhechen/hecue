import type { Plan, Review } from "@hecue/contracts";
import { reserve, settle, totals, type Charge, type Usage } from "./meter.ts";
import { assess } from "./assessment.ts";

type Phase = "planning" | "ready" | "running" | "waiting" | "finished" | "canceled";
export type Artifact = { file: string; sha256: string; bytes: number; sourceId?: string };
export type Attempt = {
  id: string;
  kind: "baseline" | "candidate" | "design" | "challenge";
  hypothesis: string;
  prediction: string;
  started: number;
  limitMs: number;
};
export type Receipt = {
  writer?: "none" | "fixture" | "handoff" | "codex" | "local";
  usage?: Usage | null;
  review: Review;
  artifacts: Artifact[];
  manifest: string;
  patch: string | null;
  elapsedMs: number;
};
export type Event =
  | { type: "planned"; plan: Plan }
  | { type: "revised"; plan: Plan; actor: string; reason: string }
  | { type: "approved"; grant: string; expires: number; model?: boolean }
  | { type: "reserved"; operationId: string; grant: string; at: number; inputDigest: string; sourceDigest?: string; hostVersion: string }
  | { type: "unlaunched"; operationId: string }
  | { type: "metered"; operationId: string; usage: Usage | null }
  | { type: "paused" | "resumed" | "canceled" | "revoked"; at: number }
  | { type: "started"; operation: Attempt; grant: string; paths: string[] }
  | { type: "prepared"; operationId: string; plan: Plan; elapsedMs: number }
  | { type: "received"; receipt: Receipt }
  | { type: "stopped"; operationId: string; elapsedMs: number; reason: string }
  | { type: "reviewed"; review: Review; artifact: Artifact };

export type State = {
  plan: Plan;
  phase: Phase;
  suspended: boolean;
  grant: { id: string; expires: number; model?: boolean } | null;
  charges: Charge[];
  active: Attempt | null;
  attempts: Attempt[];
  receipts: Receipt[];
  controlDiscrepancy?: string;
  spentMs: number;
  builds: number;
};

function ensure(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function bound(plan: Plan, review: Review) {
  const task = review.task;
  return review.mode === plan.mode && task.taskId === plan.taskId && task.projectId === plan.projectId &&
    task.writerId === plan.writerId && task.environmentId === plan.environmentId &&
    task.revision === plan.revision && task.request === plan.request &&
    JSON.stringify(task.criteria) === JSON.stringify(plan.criteria);
}

function elapsed(amount: number) {
  ensure(Number.isSafeInteger(amount) && amount >= 0, "Invalid usage");
  return amount;
}

function settledPhase(receipts: Receipt[]): Phase {
  const last = receipts.at(-1);
  if (!last) return "ready";
  const status = assess(last.review).status;
  return status === "passed" ? "finished" : status === "failed" ? "ready" : "waiting";
}

// A generated control describes behavior to preserve. If the unchanged input
// contradicts it, editing the project to satisfy that assumption is unsafe.
function failedControls(plan: Plan, findings: ReturnType<typeof assess>["findings"]) {
  if (!plan.intent || !plan.project) return;
  const { categories } = plan.intent;
  const failures = new Set(findings.filter(f => f.status === "failed").map(f => f.criterionId));
  const ids = plan.project.checks.filter((c, i) => categories[i] === "control" && failures.has(c.id)).map(c => c.id);
  if (ids.length) {
    return "Baseline control failed (" + ids.join(", ") + "). Review the expected behavior and create a new task before editing.";
  }
}

function initial(plan: Plan): State {
  return { plan, phase: "planning", suspended: false, grant: null, active: null, attempts: [],
    receipts: [], charges: [], spentMs: 0, builds: 0 };
}

export function planningStep(plan: Plan) {
  return plan.intent?.stage === "mapped" ? "design" : plan.intent?.stage === "drafted" ? "challenge" : undefined;
}

function same(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

// A planner can narrow the approved edit list. The second pass can only add
// independent checks. Neither call can change the request, files or budget.
function prepared(original: Plan, next: Plan) {
  const before = original.intent, after = next.intent;
  const a = original.project, b = next.project;
  ensure(before && after && a && b && original.taskId === next.taskId && original.projectId === next.projectId &&
    original.revision === next.revision && original.inputDigest === next.inputDigest && original.request === next.request &&
    original.writerId === next.writerId && same(original.memory, next.memory) &&
    same(original.modelLimit, next.modelLimit) && same(original.budget, next.budget) &&
    same(a.files, b.files) && same(a.share, b.share) && next.writable.every(path => original.writable.includes(path)),
    "Planning cannot expand authority");
  for (const field of ["entries", "imports", "external", "scripts", "omitted", "warnings", "browserBuild", "sqlite"] as const) {
    ensure(same(before[field], after[field]), "Repository map changed");
  }
  if (before.stage === "mapped") {
    ensure(after.stage === "drafted", "Missing initial design");
  } else {
    ensure(before.stage === "drafted" && after.stage === "locked" &&
      before.primaryCount === after.primaryCount && before.lessonDecision === after.lessonDecision && same(before.assumptions, after.assumptions) &&
      same(original.writable, next.writable) && same(a.build, b.build) && same(a.checks, b.checks.slice(0, a.checks.length)) &&
      same(before.categories, after.categories.slice(0, a.checks.length)), "Review must preserve the original checks");
  }
}

// Only a terminal receipt can settle an in-flight operation, including after cancellation.
export function transition(previous: State | undefined, event: Event): State {
  if (event.type === "planned") {
    ensure(!previous && event.plan.revision === 1 && (!event.plan.intent || event.plan.intent.stage === "mapped"), "Plan already exists or invalid revision");
    return initial(event.plan);
  }
  ensure(previous, "A plan is required");
  const state = previous;
  const { plan, phase, grant, active } = state;
  const canceled = phase === "canceled";
  if (state.controlDiscrepancy && (event.type === "started" || event.type === "resumed")) {
    throw new Error(state.controlDiscrepancy);
  }
  switch (event.type) {
    case "revised":
      ensure(!active && !canceled && event.actor.trim() && event.reason.trim(), "Revision needs attribution and an idle task");
      ensure(event.plan.mode === plan.mode && event.plan.taskId === plan.taskId && event.plan.projectId === plan.projectId &&
        event.plan.inputDigest === plan.inputDigest && event.plan.revision === plan.revision + 1,
        "Invalid revision");
      ensure(event.plan.writerId === plan.writerId && same(event.plan.memory, plan.memory) &&
        JSON.stringify(event.plan.modelLimit) === JSON.stringify(plan.modelLimit), "Cannot change writer limits");
      if (plan.intent || event.plan.intent) {
        ensure(same(event.plan.intent, plan.intent) && same(event.plan.project, plan.project) &&
          same(event.plan.writable, plan.writable), "Cannot change an approved scope or its checks");
      }
      return { ...initial(event.plan), charges: state.charges, spentMs: state.spentMs, builds: state.builds, attempts: state.attempts };
    case "approved":
      ensure(!active && phase === "planning" && event.grant && Number.isSafeInteger(event.expires), "Cannot approve");
      ensure(Boolean(plan.modelLimit) === (event.model === true), "Explicit model approval required");
      if (plan.modelLimit?.hardLimitMicros !== undefined) throw new Error("A hard spending limit cannot be enforced");
      return { ...state, phase: settledPhase(state.receipts),
        grant: { id: event.grant, expires: event.expires, ...(event.model && { model: true }) } };
    case "reserved": {
      ensure(active && active.id === event.operationId && active.kind !== "baseline" &&
        phase === "running" && grant?.model && grant.id === event.grant && plan.modelLimit,
        "No matching model grant");
      ensure(Number.isSafeInteger(event.at) && event.at >= active.started && event.at < grant.expires &&
        event.at < active.started + active.limitMs && event.inputDigest === plan.inputDigest &&
        typeof event.hostVersion === "string" && event.hostVersion.trim(), "Invalid dispatch binding or deadline");
      if (plan.modelLimit.hostVersion) {
        ensure(event.hostVersion === plan.modelLimit.hostVersion, "Host version mismatch");
      }
      if (plan.mode === "project") {
        ensure(event.sourceDigest === (active.kind === "candidate" ? state.receipts.at(-1)?.manifest : plan.inputDigest), "Stale proposal input");
      }
      return { ...state, charges: reserve(state.charges, active.id, plan.modelLimit) };
    }
    case "unlaunched":
      ensure(active && active.id === event.operationId, "No reservation on this attempt");
      return { ...state, charges: settle(state.charges, active.id, null, "void") };
    case "metered": {
      const late = event.usage && state.charges.some(c => c.attemptId === event.operationId && c.status === "unknown");
      ensure(late || active?.id === event.operationId, "Usage targets another attempt");
      return { ...state, charges: settle(state.charges, event.operationId, event.usage, event.usage ? "settled" : "unknown") };
    }
    case "revoked":
      ensure(!canceled && grant, "No active grant");
      return { ...state, phase: "waiting", suspended: true, grant: null };
    case "paused":
      ensure(phase === "ready" || phase === "running", "Cannot pause");
      return { ...state, phase: "waiting", suspended: true };
    case "resumed":
      ensure(phase === "waiting" && !active, "Reconcile outstanding work before resuming");
      return grant && grant.expires > event.at ? { ...state, phase: settledPhase(state.receipts), suspended: false }
        : { ...state, phase: "planning", suspended: false, grant: null };
    case "canceled":
      ensure(!canceled, "Task already canceled");
      return { ...state, phase: "canceled", grant: null };
    case "started": {
      const op = event.operation;
      const candidate = op.kind === "candidate";
      ensure(!active && phase === "ready" && grant && grant.id === event.grant, "Task or grant is not ready");
      ensure(op.id && !state.attempts.some(a => a.id === op.id), "Duplicate attempt");
      ensure(Number.isSafeInteger(op.started) && Number.isSafeInteger(op.limitMs) &&
        op.limitMs > 0 && op.limitMs <= grant.expires - op.started, "Grant expired or too short");
      ensure(op.limitMs + state.spentMs + plan.budget.reserveMs <= plan.budget.totalMs, "Budget exhausted");
      const step = planningStep(plan);
      ensure(op.kind === (step ?? (candidate ? "candidate" : "baseline")), "Complete planning before execution");
      if (step) {
        ensure(grant.model && plan.modelLimit && !event.paths.length && !state.receipts.length, "Invalid planning grant");
        reserve(state.charges, op.id, plan.modelLimit);
      }
      ensure(candidate === Boolean(state.receipts.length), "Check the baseline before changing it");
      ensure(event.paths.length === 0 || (candidate && event.paths.every(path => plan.writable.includes(path))),
        "Write outside grant");
      if (candidate) {
        if (plan.modelLimit) {
          ensure(grant.model, "Missing model grant");
          reserve(state.charges, op.id, plan.modelLimit);
        }
        ensure(event.paths.length && op.hypothesis.trim() && op.prediction.trim(), "A scoped repair needs a prediction");
        ensure(state.builds < plan.budget.maxBuilds, "Build limit reached");
        ensure(state.attempts.filter(a => a.kind === "candidate" && a.hypothesis === op.hypothesis).length < 2,
          "Change the repair hypothesis");
        const current = state.receipts.at(-1)!;
        ensure(assess(current.review).status === "failed", "A measured failure is required for repair");
      }
      return { ...state, phase: "running", active: op, attempts: [...state.attempts, op],
        builds: state.builds + Number(candidate) };
    }
    case "stopped":
      ensure(active && active.id === event.operationId && event.reason.trim(), "Unknown stop");
      return { ...state, active: null, phase: canceled ? "canceled" : "waiting",
        charges: state.charges.some(c => c.attemptId === active.id && c.status === "reserved")
          ? settle(state.charges, active.id, null, "unknown") : state.charges,
        spentMs: state.spentMs + elapsed(event.elapsedMs) };
    case "prepared": {
      ensure(active && active.id === event.operationId && active.kind === planningStep(plan) && phase === "running" &&
        grant?.model && event.elapsedMs <= active.limitMs, "No active planning step");
      ensure(state.charges.some(c => c.attemptId === active.id && c.status === "settled") &&
        totals(state.charges).usageComplete, "Missing planning usage");
      prepared(plan, event.plan);
      return { ...state, phase: "ready", active: null, plan: event.plan, spentMs: state.spentMs + elapsed(event.elapsedMs) };
    }
    case "received": {
      ensure(!planningStep(plan), "A planning call cannot produce a verdict");
      const receipt = event.receipt;
      const { review } = receipt;
      const prior = state.receipts.find(r => r.review.task.attemptId === review.task.attemptId);
      if (prior) {
        ensure(JSON.stringify(prior) === JSON.stringify(receipt), "Conflicting receipt");
        return state;
      }
      ensure(active && active.id === review.task.attemptId && bound(plan, review), "Receipt does not match dispatch");
      ensure(active.id === review.task.candidateId, "Candidate does not match dispatch");
      const decision = assess(review);
      if (plan.mode === "project") {
        ensure(receipt.manifest === review.task.buildId &&
          (active.kind === "candidate" ? receipt.writer + "-writer" === plan.writerId
            : receipt.manifest === plan.inputDigest && receipt.writer === "none"), "Project receipt scope mismatch");
        ensure(!decision.excluded.length, "Ineligible project observation");
      }
      ensure(receipt.elapsedMs <= active.limitMs, "Time limit exceeded");
      ensure((active.kind === "candidate") === Boolean(receipt.patch), "Unexpected or missing patch");
      if (plan.modelLimit && active.kind === "candidate") {
        const charge = state.charges.find(c => c.attemptId === active.id);
        ensure(receipt.writer && receipt.writer + "-writer" === plan.writerId, "Receipt writer mismatch");
        ensure(charge?.status === "settled" && totals(state.charges).usageComplete &&
          receipt.usage && charge.usage && charge.usage.inputTokens === receipt.usage.inputTokens &&
          charge.usage.outputTokens === receipt.usage.outputTokens &&
          charge.usage.cachedInputTokens === receipt.usage.cachedInputTokens, "Missing or inconsistent usage receipt");
      }
      const total = state.spentMs + elapsed(receipt.elapsedMs);
      const controlDiscrepancy = active.kind === "baseline" && failedControls(plan, decision.findings);
      const next = decision.status === "passed" ? "finished" :
        decision.status === "failed" && !controlDiscrepancy ? "ready" : "waiting";
      return { ...state, phase: canceled ? "canceled" : phase === "waiting" ? "waiting" : next,
        ...(controlDiscrepancy && { controlDiscrepancy }),
        active: null, receipts: [...state.receipts, receipt], spentMs: total };
    }
    case "reviewed": {
      const receipt = state.receipts.at(-1);
      ensure(!active && !state.suspended && grant && !canceled && receipt && bound(plan, event.review), "No eligible build");
      ensure(JSON.stringify(receipt.review.task) === JSON.stringify(event.review.task), "Review targets another build");
      const before = receipt.review.evidence;
      const after = event.review.evidence;
      ensure(after.length === before.length + 1 &&
        JSON.stringify(before) === JSON.stringify(after.slice(0, -1)), "Reviews must append one finding");
      const observation = after.at(-1)!;
      ensure(observation.method !== "artifact" && event.artifact.sourceId === observation.sourceId &&
        !before.some(item => item.sourceId === observation.sourceId),
        "Review must reference a matching independent source");
      const decision = assess(event.review);
      ensure(!decision.excluded.length, "Ineligible finding");
      const updated = { ...receipt, review: event.review, artifacts: [...receipt.artifacts, event.artifact] };
      return { ...state, phase: decision.status === "passed" ? "finished" : decision.status === "failed" ? "ready" : "waiting",
        receipts: [...state.receipts.slice(0, -1), updated] };
    }
  }
}

export function replay(events: readonly Event[]): State {
  let state: State | undefined;
  for (const event of events) state = transition(state, event);
  ensure(state, "Empty task history");
  return state;
}
