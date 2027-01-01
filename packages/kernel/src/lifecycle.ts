import type { Plan, Review } from "@hecue/contracts";
import { reserve, settle, totals, type Charge, type Usage } from "./meter.ts";
import { assess } from "./assessment.ts";

type Phase = "planning" | "ready" | "running" | "waiting" | "finished" | "canceled";
export type Artifact = { file: string; sha256: string; bytes: number; sourceId?: string };
export type Attempt = {
  id: string;
  kind: "baseline" | "candidate" | "design" | "challenge" | "judge";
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
type Correction = "anchor" | "overlap" | "unchanged" | "count" | "ambiguous";
export type Event =
  | { type: "planned"; plan: Plan }
  | { type: "revised"; plan: Plan; actor: string; reason: string }
  | { type: "approved"; grant: string; expires: number; model?: boolean }
  | { type: "extended"; previousGrant: string; grant: string; at: number; maxCalls: number }
  | { type: "reserved"; operationId: string; grant: string; at: number; inputDigest: string; sourceDigest?: string; hostVersion: string; model?: string }
  | { type: "unlaunched"; operationId: string }
  | { type: "metered"; operationId: string; usage: Usage | null }
  | { type: "paused" | "resumed" | "canceled" | "revoked"; at: number }
  | { type: "started"; operation: Attempt; grant: string; paths: string[] }
  | { type: "prepared"; operationId: string; plan: Plan; elapsedMs: number }
  | { type: "received"; receipt: Receipt }
  | { type: "judged"; operationId: string; elapsedMs: number; review: Review; artifact: Artifact; uncertain: boolean }
  | { type: "stopped"; operationId: string; elapsedMs: number; reason: string; correction?: Correction }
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
  correction?: { operationId: string; hint: Correction };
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

function awaitingJudge(plan: Plan, decision: ReturnType<typeof assess>): boolean {
  return !!plan.outcomeReview && decision.status === "pending" && !decision.excluded.length &&
    decision.findings.some(f => f.criterionId === "outcome-review" && f.required && f.status === "pending") &&
    decision.findings.every(f => !f.required || f.criterionId === "outcome-review" || f.status === "passed");
}

export function needsJudgment(state: State): boolean {
  const latest = state.receipts.at(-1);
  return !!state.plan.outcomeReview && !!latest && state.phase === "ready" && !!state.grant?.model &&
    !state.suspended && !state.controlDiscrepancy && awaitingJudge(state.plan, assess(latest.review));
}

function settledPhase(plan: Plan, decision?: ReturnType<typeof assess>): Phase {
  if (!decision || decision.status === "failed" || awaitingJudge(plan, decision)) return "ready";
  return decision.status === "passed" ? "finished" : "waiting";
}

function resumePhase(state: State) {
  const latest = state.receipts.at(-1);
  return settledPhase(state.plan, latest && assess(latest.review));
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
    original.reviewPolicy === next.reviewPolicy && original.writerId === next.writerId && same(original.memory, next.memory) &&
    same(original.outcomeReview, next.outcomeReview) && same(original.modelLimit, next.modelLimit) && same(original.budget, next.budget) &&
    same(a.files, b.files) && same(a.share, b.share) && next.writable.every(path => original.writable.includes(path)),
    "Planning cannot expand authority");
  for (const field of ["entries", "imports", "external", "scripts", "omitted", "warnings", "browserBuild", "browserControls", "sqlite"] as const) {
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
        event.plan.inputDigest === plan.inputDigest && event.plan.reviewPolicy === plan.reviewPolicy && event.plan.revision === plan.revision + 1,
        "Invalid revision");
      ensure(event.plan.writerId === plan.writerId && same(event.plan.memory, plan.memory) &&
        same(event.plan.outcomeReview, plan.outcomeReview) &&
        JSON.stringify(event.plan.modelLimit) === JSON.stringify(plan.modelLimit), "Cannot change writer limits");
      if (plan.intent || event.plan.intent) {
        ensure(same(event.plan.intent, plan.intent) && same(event.plan.project, plan.project) &&
          same(event.plan.writable, plan.writable), "Cannot change an approved scope or its checks");
      }
      return { ...initial(event.plan), charges: state.charges, spentMs: state.spentMs, builds: state.builds, attempts: state.attempts,
        ...(state.correction && { correction: state.correction }) };
    case "approved":
      ensure(!active && phase === "planning" && event.grant && Number.isSafeInteger(event.expires), "Cannot approve");
      ensure(Boolean(plan.modelLimit) === (event.model === true), "Explicit model approval required");
      if (plan.modelLimit?.hardLimitMicros !== undefined) throw new Error("A hard spending limit cannot be enforced");
      return { ...state, phase: resumePhase(state),
        grant: { id: event.grant, expires: event.expires, ...(event.model && { model: true }) } };
    case "extended": {
      // A separate operator grant can fund one more repair and review after
      // rejection. No automatic renewal, extra builds or reset of prior usage.
      const limit = plan.modelLimit, last = state.receipts.at(-1);
      const meter = totals(state.charges);
      ensure(plan.outcomeReview && limit?.judging && phase === "ready" && !state.suspended &&
        !active && !state.controlDiscrepancy && grant?.model && grant.id === event.previousGrant &&
        event.grant && event.grant !== grant.id && Number.isSafeInteger(event.at) && event.at < grant.expires &&
        last && last.review.evidence.some(e => e.criterionId === "outcome-review" && e.outcome === "violated") &&
        state.builds < plan.budget.maxBuilds && meter.usageComplete && meter.calls === limit.maxCalls &&
        event.maxCalls === limit.maxCalls + 2 && event.maxCalls <= 8, "No eligible repair and review extension");
      const modelLimit = { ...limit, maxCalls: event.maxCalls };
      reserve(state.charges, event.grant, modelLimit);
      return { ...state, plan: { ...plan, modelLimit }, grant: { ...grant, id: event.grant } };
    }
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
        const latest = active.kind === "candidate" || active.kind === "judge";
        ensure(event.sourceDigest === (latest ? state.receipts.at(-1)?.manifest : plan.inputDigest), "Stale proposal input");
      }
      if (plan.outcomeReview) {
        const review = active.kind === "challenge" || active.kind === "judge";
        ensure(event.model === (review ? plan.outcomeReview.reviewer : plan.outcomeReview.writer), "Model selector mismatch");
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
      return grant && grant.expires > event.at ? { ...state, phase: resumePhase(state), suspended: false }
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
      if (step) {
        ensure(op.kind === step, "Complete planning before execution");
        ensure(grant.model && plan.modelLimit && !event.paths.length && !state.receipts.length, "Invalid planning grant");
        reserve(state.charges, op.id, plan.modelLimit);
      } else if (needsJudgment(state)) {
        ensure(op.kind === "judge", "Complete judgment before further execution");
        ensure(grant.model && plan.modelLimit?.judging && !event.paths.length &&
          /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(op.id), "Invalid judgment grant or operation");
        reserve(state.charges, op.id, plan.modelLimit);
      } else {
        ensure(op.kind === (state.receipts.length ? "candidate" : "baseline"),
          op.kind === "judge" ? "No pending judgment" : "Check the baseline before changing it");
      }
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
      if (event.correction !== undefined) {
        const limit = plan.modelLimit;
        ensure(plan.outcomeReview?.guidance && limit?.judging && active.kind === "candidate" &&
          !state.correction && ["anchor", "overlap", "unchanged", "count", "ambiguous"].includes(event.correction) &&
          state.charges.some(c => c.attemptId === active.id && c.status === "settled"), "Invalid edit correction");
        const accounting = totals(state.charges);
        const spentMs = state.spentMs + elapsed(event.elapsedMs);
        // Keep the charge, consumed build slot and deadline. Reserve room
        // for a new proposal and its independently metered assessment.
        if (phase === "running" && !state.suspended && grant?.model && accounting.usageComplete &&
            state.builds < plan.budget.maxBuilds && accounting.calls + 2 <= limit.maxCalls &&
            (limit.maxTokens === undefined || accounting.totalTokens < limit.maxTokens) &&
            plan.budget.totalMs - spentMs - plan.budget.reserveMs > 10000 && event.elapsedMs <= active.limitMs &&
            grant.expires - active.started - event.elapsedMs > 10000) {
          return { ...state, active: null, phase: "ready", spentMs,
            correction: { operationId: active.id, hint: event.correction } };
        }
      }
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
      ensure(active && active.kind !== "judge" && active.id === review.task.attemptId && bound(plan, review), "Receipt does not match dispatch");
      if (plan.outcomeReview) {
        const source = active.id + ".outcome-review";
        ensure(!review.evidence.some(e => e.criterionId === "outcome-review" || e.id === source || e.sourceId === source) &&
          !receipt.artifacts.some(a => a.sourceId === source), "Outcome review requires a separate judgment");
      }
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
      const controlDiscrepancy = (active.kind === "baseline" && failedControls(plan, decision.findings)) ||
        (plan.reviewPolicy === "strict-v1" && decision.findings.some(f =>
          f.criterionId === "acceptance-review" && f.status === "failed") &&
          "Acceptance checks need review. Inspect the counterexamples and create a new task with stronger checks before editing.");
      const next = controlDiscrepancy ? "waiting" : settledPhase(plan, decision);
      return { ...state, phase: canceled ? "canceled" : phase === "waiting" ? "waiting" : next,
        ...(controlDiscrepancy && { controlDiscrepancy }),
        active: null, receipts: [...state.receipts, receipt], spentMs: total };
    }
    case "judged":
    case "reviewed": {
      const receipt = state.receipts.at(-1);
      ensure(!state.suspended && grant && !canceled && receipt && bound(plan, event.review), "No eligible build");
      if (event.type === "judged") {
        ensure(active?.kind === "judge" && active.id === event.operationId && phase === "running" &&
          grant.model && event.elapsedMs <= active.limitMs && awaitingJudge(plan, assess(receipt.review)), "No active judgment");
        ensure(state.charges.some(c => c.attemptId === active.id && c.status === "settled") &&
          totals(state.charges).usageComplete, "Missing judgment usage");
      } else {
        ensure(!active && !plan.outcomeReview, "No eligible build");
      }
      ensure(event.review.protocolVersion === receipt.review.protocolVersion &&
        same(receipt.review.task, event.review.task), "Review targets another build");
      const before = receipt.review.evidence;
      const after = event.review.evidence;
      ensure(after.length === before.length + 1 && same(before, after.slice(0, -1)), "Reviews must append one finding");
      const observation = after.at(-1)!;
      ensure(observation.method !== "artifact" && event.artifact.sourceId === observation.sourceId &&
        !before.some(item => item.sourceId === observation.sourceId),
        "Review must reference a matching independent source");
      const decision = assess(event.review);
      ensure(!decision.excluded.length, "Ineligible finding");
      let spentMs = state.spentMs;
      if (event.type === "judged") {
        const { attemptId } = receipt.review.task;
        const source = attemptId + ".outcome-review";
        const { artifact, uncertain, operationId } = event;
        ensure(observation.criterionId === "outcome-review" && observation.method === "design-review" &&
          observation.reviewerId === "outcome-judge" && observation.sourceId === source && observation.id === source &&
          (observation.outcome === "met" || observation.outcome === "violated") &&
          typeof uncertain === "boolean" && (!uncertain || observation.outcome === "violated"), "Invalid outcome judgment");
        ensure(artifact.file === attemptId + "/evidence/" + operationId + ".judgment.json" &&
          /^[a-f0-9]{64}$/.test(artifact.sha256) && Number.isSafeInteger(artifact.bytes) && artifact.bytes > 0 &&
          !receipt.artifacts.some(a => a.file === artifact.file), "Invalid judgment artifact");
        spentMs += elapsed(event.elapsedMs);
      }
      const updated = { ...receipt, review: event.review, artifacts: [...receipt.artifacts, event.artifact] };
      const uncertain = event.type === "judged" && event.uncertain;
      return { ...state, active: null, spentMs, phase: uncertain ? "waiting" : settledPhase(plan, decision),
        ...(uncertain && { controlDiscrepancy: "Independent review was inconclusive. Inspect the evidence and create a new task before editing." }),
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
