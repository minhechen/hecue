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
  preliminary?: { review: Review; artifact: Artifact };
  writer?: "none" | "fixture" | "handoff" | "codex" | "local";
  usage?: Usage | null;
  review: Review;
  artifacts: Artifact[];
  manifest: string;
  patch: string | null;
  elapsedMs: number;
};
type Correction = "anchor" | "overlap" | "unchanged" | "count" | "ambiguous";
export type Counterexample = {
  taskId: string; revision: number; environmentId: string; grant: string; at: number;
  criterionId: string; actor: string; reason: string; reference: string; rejected: string;
  criteriaDigest: string; artifacts: Artifact[];
};
type Remeasurement = {
  type: "remeasured"; revision: number; grant: string; started: number; elapsedMs: number; matched: boolean;
  attempts: { attemptId: string; buildId: string; artifacts: Artifact[] }[];
};
export type Event =
  | Remeasurement
  | { type: "challenged"; result: Counterexample }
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
  | { type: "judged"; operationId: string; elapsedMs: number; review: Review; artifact: Artifact; uncertain: boolean; supplement?: true }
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
  // A stopped attempt can still return a result. Its original binding survives
  // revisions, but the result must never enter the list of selectable builds.
  stoppedAttempts?: { operation: Attempt; plan: Plan; elapsedMs: number; receipt?: Receipt }[];
  counterexample?: Counterexample;
  remeasurements?: Remeasurement[];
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

type Account = Pick<State, "plan" | "charges" | "attempts">;

// The operator sets fixed internal rates before approval. Provider charges
// remain independent. A proven non-launch is the only refundable reservation.
function launchRate(plan: Plan, step: Attempt["kind"]) {
  const rates = plan.modelLimit!.allocation!;
  return plan.outcomeReview && (step === "challenge" || step === "judge") ? rates.reviewerMicros : rates.writerMicros;
}

export function allocationBalance({ plan, charges, attempts }: Account) {
  const rates = plan.modelLimit?.allocation;
  if (!rates) return;
  let remainingMicros = rates.limitMicros - rates.overheadMicros;
  const launches = charges.filter(c => c.status !== "void").map(charge => {
    const step = attempts.find(a => a.id === charge.attemptId)?.kind;
    ensure(step && step !== "baseline", "Missing launch role");
    const micros = launchRate(plan, step);
    ensure(micros <= remainingMicros, "Task allocation exceeded");
    remainingMicros -= micros;
    return { attemptId: charge.attemptId, step, status: charge.status, micros };
  });
  return { ...rates, committedMicros: rates.limitMicros - remainingMicros, remainingMicros, launches };
}

export function canFund(account: Account, step: Attempt["kind"]) {
  if (!account.plan.modelLimit?.allocation || step === "baseline") return true;
  const { plan } = account;
  const after = allocationBalance(account)!.remainingMicros - launchRate(plan, step);
  // Do not initiate a pair that cannot be completed under the same grant.
  if (step === "design") return after >= launchRate(plan, "challenge");
  if (step === "candidate" && plan.outcomeReview) return after >= launchRate(plan, "judge");
  return after >= 0;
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
    original.recheck === next.recheck && same(original.outcomeReview, next.outcomeReview) && same(original.modelLimit, next.modelLimit) && same(original.budget, next.budget) &&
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
    case "remeasured": {
      const spentMs = state.spentMs + elapsed(event.elapsedMs);
      ensure(plan.mode === "project" && plan.project && grant && event.grant === grant.id &&
        (phase === "ready" || phase === "finished") && !active && !state.suspended && !state.controlDiscrepancy &&
        !state.counterexample && totals(state.charges).usageComplete && plan.revision === event.revision &&
        typeof event.matched === "boolean" && event.attempts.length &&
        Number.isSafeInteger(event.started) && event.started >= (state.attempts.at(-1)?.started ?? 0) &&
        event.elapsedMs > 0 && event.started + event.elapsedMs <= grant.expires &&
        spentMs + plan.budget.reserveMs <= plan.budget.totalMs, "Remeasurement needs a valid grant and time budget");
      const used = new Set(state.remeasurements?.flatMap(r => r.attempts.map(a => a.attemptId)));
      for (const { attemptId, buildId, artifacts } of event.attempts) {
        const receipt = state.receipts.find(r => r.review.task.attemptId === attemptId);
        ensure(receipt && receipt.manifest === buildId && !used.has(attemptId) &&
          artifacts.length && new Set(artifacts.map(a => a.file)).size === artifacts.length,
          "Remeasure each recorded build at most once");
        used.add(attemptId);
        for (const artifact of artifacts) {
          const observation = receipt.review.evidence.find(e => e.sourceId === artifact.sourceId);
          ensure(observation?.method === "artifact" && artifact.sourceId === attemptId + "." + observation.criterionId &&
            [".json", ".png", ".review.png", ".download"].some(ext =>
              artifact.file === attemptId + "/evidence/" + observation.criterionId + ext) &&
            !artifact.file.endsWith(".judgment.json") && /^[a-f0-9]{64}$/.test(artifact.sha256) &&
            receipt.artifacts.some(a => same(artifact, a)), "Only recorded observer evidence may be remeasured");
        }
      }
      return { ...state, spentMs, remeasurements: [...(state.remeasurements ?? []), event] };
    }
    case "challenged": {
      const result = event.result;
      const current = state.receipts.at(-1);
      const hash = (s: string) => /^[a-f0-9]{64}$/.test(s);
      ensure(plan.project && grant && result.grant === grant.id && !active && !canceled && !state.suspended &&
        !state.counterexample && Number.isSafeInteger(result.at) && result.at < grant.expires &&
        current && current.manifest === result.rejected && result.reference !== result.rejected &&
        hash(result.reference) && hash(result.rejected) && hash(result.criteriaDigest) &&
        result.taskId === plan.taskId && result.revision === plan.revision && result.environmentId === plan.environmentId &&
        plan.project.checks.some(c => c.id === result.criterionId) &&
        current.review.evidence.some(e => e.criterionId === result.criterionId && e.outcome === "met") &&
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(result.actor) && result.actor !== plan.writerId &&
        result.reason.trim() && result.reason.length <= 512 && !/[\p{Cc}\p{Cf}]/u.test(result.reason) &&
        result.artifacts.length && result.artifacts.every(a => hash(a.sha256) && a.file.startsWith("comparison/")),
        "Invalid or unrelated counterexample");
      return { ...state, phase: "waiting", counterexample: result,
        controlDiscrepancy: "A confirmed defect passed " + result.criterionId +
          ". Add a distinguishing check and reassess both builds before delivery." };
    }
    case "revised":
      ensure(!state.counterexample, "An invalidated check needs a new comparison with stronger evidence");
      ensure(!active && !canceled && event.actor.trim() && event.reason.trim(), "Revision needs attribution and an idle task");
      ensure(event.plan.mode === plan.mode && event.plan.taskId === plan.taskId && event.plan.projectId === plan.projectId &&
        event.plan.inputDigest === plan.inputDigest && event.plan.reviewPolicy === plan.reviewPolicy && event.plan.revision === plan.revision + 1,
        "Invalid revision");
      ensure(event.plan.writerId === plan.writerId && same(event.plan.memory, plan.memory) &&
        event.plan.recheck === plan.recheck && same(event.plan.outcomeReview, plan.outcomeReview) &&
        JSON.stringify(event.plan.modelLimit) === JSON.stringify(plan.modelLimit), "Cannot change writer limits");
      if (plan.intent || event.plan.intent) {
        ensure(same(event.plan.intent, plan.intent) && same(event.plan.project, plan.project) &&
          same(event.plan.writable, plan.writable), "Cannot change an approved scope or its checks");
      }
      return { ...initial(event.plan), charges: state.charges, spentMs: state.spentMs, builds: state.builds, attempts: state.attempts,
        ...(state.stoppedAttempts && { stoppedAttempts: state.stoppedAttempts }),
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
      ensure(canFund(state, "candidate"), "The task allocation cannot fund another repair and review");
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
      ensure(canFund(state, active.kind), "Task allocation exhausted before dispatch");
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
      ensure(canFund(state, op.kind), "Task allocation cannot fund the next operation and any required review");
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
            state.builds < plan.budget.maxBuilds && accounting.calls + 2 <= limit.maxCalls && canFund(state, "candidate") &&
            (limit.maxTokens === undefined || accounting.totalTokens < limit.maxTokens) &&
            plan.budget.totalMs - spentMs - plan.budget.reserveMs > 10000 && event.elapsedMs <= active.limitMs &&
            grant.expires - active.started - event.elapsedMs > 10000) {
          return { ...state, active: null, phase: "ready", spentMs,
            correction: { operationId: active.id, hint: event.correction } };
        }
      }
      return { ...state, active: null, phase: canceled ? "canceled" : "waiting",
        ...(!event.correction && (active.kind === "baseline" || active.kind === "candidate") && {
          stoppedAttempts: [...(state.stoppedAttempts ?? []), { operation: active, plan, elapsedMs: event.elapsedMs }],
        }),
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
      const receipt = event.receipt;
      ensure(!receipt.preliminary, "A writer cannot request reassessment");
      const { review } = receipt;
      const id = review.task.attemptId;
      const stopped = state.stoppedAttempts?.find(s => s.operation.id === id);
      const prior = stopped?.receipt ?? state.receipts.find(r => r.review.task.attemptId === id);
      if (prior) {
        ensure(same(prior, receipt), "Conflicting receipt");
        return state;
      }
      const attempt = stopped?.operation ?? active;
      const original = stopped?.plan ?? plan;
      ensure(!planningStep(original), "A planning call cannot produce a verdict");
      ensure(attempt && (attempt.kind === "baseline" || attempt.kind === "candidate") && attempt.id === id &&
        bound(original, review), "Receipt does not match dispatch");
      if (original.outcomeReview) {
        const source = id + ".outcome-review";
        ensure(!review.evidence.some(e => e.criterionId === "outcome-review" || e.id === source || e.sourceId === source) &&
          !receipt.artifacts.some(a => a.sourceId === source), "Outcome review requires a separate judgment");
      }
      ensure(id === review.task.candidateId, "Candidate does not match dispatch");
      const decision = assess(review);
      if (original.mode === "project") {
        ensure(receipt.manifest === review.task.buildId &&
          (attempt.kind === "candidate" ? receipt.writer + "-writer" === original.writerId
            : receipt.manifest === original.inputDigest && receipt.writer === "none"), "Project receipt scope mismatch");
        ensure(!decision.excluded.length, "Ineligible project observation");
      }
      ensure(elapsed(receipt.elapsedMs) <= attempt.limitMs, "Time limit exceeded");
      ensure((attempt.kind === "candidate") === Boolean(receipt.patch), "Unexpected or missing patch");
      if (original.modelLimit && attempt.kind === "candidate") {
        const charge = state.charges.find(c => c.attemptId === id);
        ensure(receipt.writer && receipt.writer + "-writer" === original.writerId, "Receipt writer mismatch");
        // The original supervisor must have metered this call independently.
        // A later operation can legitimately have its own open reservation.
        ensure(charge?.status === "settled" && (stopped || totals(state.charges).usageComplete) &&
          receipt.usage && charge.usage && charge.usage.inputTokens === receipt.usage.inputTokens &&
          charge.usage.outputTokens === receipt.usage.outputTokens &&
          charge.usage.cachedInputTokens === receipt.usage.cachedInputTokens, "Missing or inconsistent usage receipt");
      }
      if (stopped) {
        // The stop already charged this entire interval. Only a result produced
        // within that window can be reconciled, regardless of arrival order.
        ensure(receipt.elapsedMs <= stopped.elapsedMs && !decision.excluded.length &&
          (!receipt.patch || receipt.patch.startsWith(id + "/")) &&
          receipt.artifacts.every(a => a.file.startsWith(id + "/")), "Receipt conflicts with stopped attempt");
        return { ...state, stoppedAttempts: state.stoppedAttempts!.map(s => s === stopped ? { ...s, receipt } : s) };
      }
      const total = state.spentMs + receipt.elapsedMs;
      const uncovered = plan.project && review.evidence.find(e => e.outcome === "unavailable");
      const controlDiscrepancy = uncovered?.detail || (attempt.kind === "baseline" && failedControls(plan, decision.findings)) ||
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
          typeof uncertain === "boolean" && (uncertain
            ? observation.outcome === "violated" || (plan.recheck === "once" && observation.outcome === "unavailable")
            : observation.outcome === "met" || observation.outcome === "violated"), "Invalid outcome judgment");
        ensure(artifact.file === attemptId + "/evidence/" + operationId + ".judgment.json" &&
          /^[a-f0-9]{64}$/.test(artifact.sha256) && Number.isSafeInteger(artifact.bytes) && artifact.bytes > 0 &&
          !receipt.artifacts.some(a => a.file === artifact.file), "Invalid judgment artifact");
        spentMs += elapsed(event.elapsedMs);
      }
      if (event.type === "judged" && event.supplement) {
        const accounting = totals(state.charges);
        ensure(plan.recheck === "once" && !receipt.preliminary && event.uncertain && observation.outcome === "unavailable" &&
          canFund(state, "judge") && accounting.calls < plan.modelLimit!.maxCalls && (plan.modelLimit!.maxTokens === undefined ||
            accounting.totalTokens < plan.modelLimit!.maxTokens) &&
          plan.budget.totalMs - spentMs - plan.budget.reserveMs > 10000,
          "Supplement requires an inconclusive review and available budget");
        // The first opinion remains inspectable. Only another independent
        // judgment is allowed next and the writer receives no new authority.
        const pending = { ...receipt, preliminary: { review: event.review, artifact: event.artifact },
          artifacts: [...receipt.artifacts, event.artifact] };
        return { ...state, active: null, spentMs, phase: "ready",
          receipts: [...state.receipts.slice(0, -1), pending] };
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
