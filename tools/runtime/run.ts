import { restoreMissing } from "./remeasure.ts";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lessonRisk } from "../memory/service.ts";
import { collect } from "./observe.ts";
import { launchObserver } from "../web/context.ts";
import { applyHandoff, preflightHandoff, projectPayload, environment, chromiumVersion } from "../project/plan.ts";
import { ProposalError } from "../host/edits.ts";
import { repairBrief } from "../project/repair.ts";
import { judgmentInput, saveJudgment } from "../project/judgment.ts";
import { planningInput, refinePlan } from "../project/design.ts";
import { planWithCodex, proposeProjectWithCodex } from "../host/codex.ts";
import { proposeLocally } from "../host/local.ts";
import { pinnedVersion } from "../host/isolation.ts";
import { parseReview, type Plan } from "@hecue/contracts";
import { type Artifact, type Attempt, type Receipt, type Usage, canFund, needsJudgment, planningStep, totals } from "@hecue/kernel";
import { freezePatch, manifest, proposeWithCodex, restorePatch, snapshot } from "../host/index.ts";
import { append, load, recordEffect, sameDispatch, type History } from "./journal.ts";
import { checkReceipt, describe, sha } from "./evidence.ts";
import { verifySources } from "./sources.ts";
import { makePlan, scenario } from "./plans.ts";
import { schedule } from "./schedule.ts";
import { publishCandidate } from "./stage.ts";

export async function createTask(home: string, examples: string, id: string, project: string, writer: Writer["kind"] = "fixture",
                                 modelLimit?: Plan["modelLimit"]) {
  if ((writer === "codex") !== Boolean(modelLimit)) throw new Error("An explicit model call limit is required");
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new Error("Invalid task ID");
  // Validate the scenario and all plan limits before reserving a task ID.
  makePlan(project, id, "0".repeat(64), writer, modelLimit);
  const root = join(home, id);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(root, { mode: 0o700 });
  const digest = snapshot(join(examples, project), join(root, "input"));
  return append(root, undefined, { type: "planned", plan: makePlan(project, id, digest, writer, modelLimit) });
}

export type Writer =
  | { kind: "fixture" }
  | { kind: "handoff"; directory: string }
  | { kind: "codex" | "local" };

export function managedWriter(plan: Plan): Writer {
  if (plan.writerId === "local-writer") return { kind: "local" };
  if (plan.writerId === "codex-writer") return { kind: "codex" };
  throw new Error("Approve a managed plan first");
}

const approvedExamples: Record<string, string> = {
  poster: "b6db290479ddf07152c018da5d4432e12ca2069ee76537949e0d41949e2c22ea",
  settings: "3e53e3de9f46e8e015ed2648e262dc039249d3be93d8bad7b0941854c356523a",
};

function modelControls(history: History, taskRoot: string, root: string, startDigest: string,
                       attempt: Attempt, signal: AbortSignal) {
  const { plan, grant } = history.state;
  const model = plan.outcomeReview && (attempt.kind === "challenge" || attempt.kind === "judge"
    ? plan.outcomeReview.reviewer : plan.outcomeReview.writer);
  const route = model ? { model } : {};
  return {
    ...route, signal, timeoutMs: attempt.limitMs - (Date.now() - attempt.started) - 10000,
    async beforeLaunch() {
      signal.throwIfAborted();
      if (attempt.kind === "design" && plan.memory?.selection) await lessonRisk(dirname(taskRoot), plan);
      // A competing write can only be harmless when it records an older
      // attempt's receipt. Recheck all preconditions before committing.
      for (let retries = history.state.stoppedAttempts?.length ?? 0; ; retries--) {
        const current = await load(taskRoot);
        signal.throwIfAborted();
        if (!sameDispatch(history, current) || manifest(root) !== startDigest ||
            manifest(join(taskRoot, "input")) !== plan.inputDigest) throw new Error("Dispatch inputs changed");
        try {
          await append(taskRoot, current, { type: "reserved", ...route, operationId: attempt.id, at: Date.now(),
            hostVersion: plan.modelLimit?.hostVersion ?? pinnedVersion, inputDigest: plan.inputDigest, grant: grant!.id,
            ...(plan.project && { sourceDigest: startDigest }) });
          return;
        } catch (error) {
          if (!retries || !(error instanceof Error) || !error.message.includes("Concurrent task update")) throw error;
        }
      }
    },
    async unlaunched() {
      await recordEffect(taskRoot, { type: "unlaunched", operationId: attempt.id });
    },
    async onUsage(usage: Usage | null) {
      // A late charge still belongs to the original attempt, including after revocation.
      await recordEffect(taskRoot, { type: "metered", operationId: attempt.id, usage });
    },
  };
}

async function checkBrowser(limitMs: number) {
  const browser = await launchObserver(Math.min(30000, limitMs));
  try {
    if (browser.version() !== chromiumVersion) throw new Error("Browser version drift");
  } finally {
    await browser.close();
  }
}

async function prepare(root: string, locked: History, operation: Attempt, signal: AbortSignal) {
  const { plan } = locked.state;
  const input = join(root, "input");
  if (manifest(input) !== plan.inputDigest) throw new Error("Planning input changed");
  if (plan.intent!.entries.some(entry => entry.kind === "web")) await checkBrowser(operation.limitMs);
  signal.throwIfAborted();
  const risk = await lessonRisk(dirname(root), plan);
  const response = await planWithCodex({
    ...modelControls(locked, root, input, plan.inputDigest, operation, signal), ...planningInput(plan, input, risk),
  });
  signal.throwIfAborted();
  if (risk) await lessonRisk(dirname(root), plan);
  const next = refinePlan(plan, response, risk);
  if (manifest(input) !== plan.inputDigest) throw new Error("Planning input changed");
  const current = await load(root);
  signal.throwIfAborted();
  return append(root, current, { type: "prepared", operationId: operation.id, plan: next,
    elapsedMs: Date.now() - operation.started });
}

async function judgeOutcome(root: string, locked: History, op: Attempt, signal: AbortSignal) {
  const { plan, receipts } = locked.state;
  const receipt = receipts.at(-1)!;
  const work = join(root, receipt.review.task.attemptId, "build");
  function inspect() {
    signal.throwIfAborted();
    const check = checkReceipt(root, receipt, plan.inputDigest);
    if (check.missing.length || check.status !== "pending") throw new Error("Invalid outcome evidence");
    verifySources(root, receipt, plan);
    return judgmentInput(root, plan, receipt);
  }
  const packet = inspect();
  if (receipt.preliminary) {
    // Repeat in a new context. A difference is a reason to stop, never
    // permission to replace an inconvenient observation or ask for a pass.
    const temp = mkdtempSync(join(tmpdir(), "hecue-recheck-"));
    try {
      const collected = await collect(plan, work, temp, receipt.manifest, signal, undefined, join(root, "input"));
      const observations = receipt.review.evidence.filter(e => e.method === "artifact");
      if (collected.length !== observations.length || collected.some(item => {
        const file = item.criterionId + ".json";
        return !observations.some(e => e.criterionId === item.criterionId && e.outcome === item.outcome) ||
          !isDeepStrictEqual(JSON.parse(readFileSync(join(temp, file), "utf8")),
            JSON.parse(readFileSync(join(root, receipt.review.task.attemptId, "evidence", file), "utf8")));
      })) throw new Error("Independent remeasurement disagrees with the original observation");
      if (inspect().inputDigest !== packet.inputDigest) throw new Error("Reassessment evidence changed");
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
  const { request, schema, frames } = packet;
  const controls = modelControls(locked, root, work, receipt.manifest, op, signal);
  const response = await planWithCodex({
    ...controls, request, schema, frames,
    async beforeLaunch() {
      if (inspect().inputDigest !== packet.inputDigest) throw new Error("Outcome evidence changed");
      await controls.beforeLaunch();
    },
  });
  if (inspect().inputDigest !== packet.inputDigest) throw new Error("Outcome evidence changed");
  const { canSupplement, ...result } = saveJudgment(root, plan, receipt, packet, op.id, response);
  verifySources(root, { ...receipt, review: result.review, artifacts: [...receipt.artifacts, result.artifact] }, plan);
  signal.throwIfAborted();
  const current = await load(root);
  signal.throwIfAborted();
  const { grant, charges, spentMs } = current.state;
  const elapsedMs = Date.now() - op.started;
  const usage = totals(charges);
  const supplement = canSupplement && canFund(current.state, "judge") && usage.usageComplete && usage.calls < plan.modelLimit!.maxCalls &&
    (plan.modelLimit!.maxTokens === undefined || usage.totalTokens < plan.modelLimit!.maxTokens) &&
    grant && grant.expires - Date.now() > 10000 && plan.budget.totalMs - spentMs - elapsedMs - plan.budget.reserveMs > 10000;
  return recordEffect(root, { type: "judged", operationId: op.id, elapsedMs, ...result,
    ...(supplement && { supplement: true }) }, current);
}

function guidedWindow(files: number) {
  return files >= 4 ? 540000 : files >= 2 ? 390000 : 210000;
}

async function propose(writer: Writer, history: History, taskRoot: string, root: string, attempt: Attempt, signal: AbortSignal):
  Promise<{ usage: Usage | null; replacements?: readonly { path: string; content: string }[] }> {
  const { plan, grant, receipts } = history.state;
  const previous = receipts.at(-1)!;
  const startDigest = plan.project && plan.modelLimit ? previous.manifest : plan.inputDigest;
  const controls = modelControls(history, taskRoot, root, startDigest, attempt, signal);
  if ((writer.kind === "codex" || writer.kind === "local") && (!plan.modelLimit || !grant?.model)) throw new Error("Model approval required");
  if (plan.project) {
    if (writer.kind === "handoff") {
      applyHandoff(plan, root, writer.directory);
      return { usage: null };
    }
    if (writer.kind === "fixture") throw new Error("No fixture writer for projects");
    if (manifest(root) !== startDigest) throw new Error("Project proposal source changed");
    // A baseline may have been measured in a different process hours earlier.
    // Fail before spending a call if the expected observer can no longer launch.
    if (plan.project.checks.some(c => c.kind === "web")) await checkBrowser(attempt.limitMs);
    // Keep observation time separate from generation even on long multi-file responses.
    const proposalWindow = plan.outcomeReview?.guidance ? guidedWindow(plan.writable.length) : 120000;
    controls.timeoutMs = Math.min(proposalWindow, attempt.limitMs) - (Date.now() - attempt.started) - 10000;
    const quality = plan.outcomeReview || plan.reviewPolicy === "strict-v1" ? verifySources(taskRoot, previous, plan) : undefined;
    const issues = quality?.cases.flatMap(c => c.findings.map(f => f.code));
    const earlier = plan.outcomeReview?.guidance && quality?.judgment
      ? receipts.slice(0, -1).findLast(r => r.review.evidence.some(e => e.criterionId === "outcome-review")) : undefined;
    const priorJudgment = earlier ? verifySources(taskRoot, earlier, plan)?.judgment : undefined;
    const brief = repairBrief(taskRoot, plan, receipts, quality?.judgment, priorJudgment);
    const correction = history.state.correction;
    const payload = { ...controls, ...projectPayload(plan, root, previous, issues, quality?.judgment, brief),
      ...(correction && history.state.attempts.at(-2)?.id === correction.operationId && { retryHint: correction.hint }) };
    const result = writer.kind === "local" ? await proposeLocally(payload, plan.modelLimit!.hostVersion!)
      : await proposeProjectWithCodex(payload);
    signal.throwIfAborted();
    return result;
  }
  const spec = scenario(plan.projectId);
  const file = join(root, "index.html");
  const source = readFileSync(file, "utf8");
  if (writer.kind === "handoff") {
    // Only a trusted copy of the synthetic fixture may be used as a proposal.
    const candidate = describe(writer.directory, "index.html");
    if (candidate.bytes > 512 * 1024) throw new Error("Proposal too large");
    writeFileSync(file, readFileSync(join(writer.directory, "index.html")));
    if (manifest(writer.directory) !== manifest(root)) throw new Error("Unexpected proposal files or mode");
    return { usage: null };
  }
  if (writer.kind === "fixture") {
    if (!source.includes(spec.before)) throw new Error("Example input changed");
    writeFileSync(file, source.replace(spec.before, spec.after));
    return { usage: null };
  }
  if (sha(source) !== approvedExamples[plan.projectId] ||
      plan.request !== spec.request) throw new Error("Only approved synthetic model inputs are supported");
  // Never send raw observations, reviewer text, paths, task identifiers or browser records.
  const failures = receipts.at(-1)!.review.evidence.filter(e => e.outcome === "violated")
    .map(e => spec.checks.find(([id]) => id === e.criterionId)?.[1]).filter(Boolean);
  const request = [spec.request, "These checks failed on the last attempt.", ...failures,
    attempt.hypothesis, attempt.prediction].join(" ");
  const result = await proposeWithCodex({ ...controls, source, request });

  signal.throwIfAborted();
  writeFileSync(file, result.replacement);
  return { usage: result.usage };
}

async function observe(root: string, history: History, op: Attempt, writer: Writer, signal: AbortSignal) {
  const { plan } = history.state;
  const directory = join(root, op.id);
  const input = join(root, "input");
  if (manifest(input) !== plan.inputDigest) throw new Error("Baseline drift");
  const work = join(directory, "build");
  const output = join(directory, "evidence");
  const previous = history.state.receipts.at(-1);
  const managed = op.kind === "candidate" && plan.project && plan.modelLimit && previous;
  if (!managed) {
    mkdirSync(directory, { mode: 0o700 });
    mkdirSync(output);
    if (snapshot(input, work) !== plan.inputDigest) throw new Error("Baseline drift");
  }
  let patch: string | null = null;
  let usage = null;
  const artifacts: Artifact[] = [];
  let fingerprint = plan.inputDigest;
  if (op.kind === "candidate") {
    const source = managed ? join(root, managed.review.task.attemptId, "build") : work;
    const result = await propose(writer, history, root, source, op, signal);
    usage = result.usage;
    patch = op.id + "/change.patch";
    fingerprint = managed
      ? publishCandidate({ input, inputDigest: plan.inputDigest, source, sourceDigest: managed.manifest, directory,
        writable: plan.writable, replacements: result.replacements, signal })
      : freezePatch(input, work, plan.writable, join(root, patch));
    artifacts.push(describe(root, patch));
  }
  signal.throwIfAborted();
  const buildId = plan.project ? fingerprint : sha(readFileSync(join(work, "index.html")));
  const results = await collect(plan, work, output, buildId, signal, undefined, input);
  signal.throwIfAborted();
  if (manifest(work) !== fingerprint || manifest(input) !== plan.inputDigest) throw new Error("Build drift");
  const binding = {
    projectId: plan.projectId, taskId: plan.taskId, revision: plan.revision,
    buildId, candidateId: op.id, attemptId: op.id, environmentId: plan.environmentId,
  };
  const evidence = results.map(result => {
    const sourceId = op.id + "." + result.criterionId;
    if (!result.files.length) throw new Error("Missing observation artifacts");
    for (const file of result.files) artifacts.push(describe(root, op.id + "/evidence/" + file, sourceId));
    return { ...binding, id: sourceId, sourceId, criterionId: result.criterionId, reviewerId: result.reviewerId,
      method: "artifact", outcome: result.outcome, detail: result.detail };
  });
  const review = parseReview({ protocolVersion: 1, mode: plan.mode, evidence,
    task: { ...binding, writerId: plan.writerId, request: plan.request, criteria: plan.criteria } });
  return { review, artifacts, manifest: fingerprint, patch, usage };
}

export async function perform(root: string, history: History, writer: Writer = { kind: "fixture" }, automatic = false) {
  const { plan, grant, receipts, spentMs } = history.state;
  const current = receipts.at(-1);
  const step = planningStep(plan);
  const judging = needsJudgment(history.state);
  const failures = current?.review.evidence.filter(e => e.outcome === "violated").map(e => e.criterionId);
  const spec = plan.project ? {
    hypothesis: history.state.correction && history.state.attempts.at(-1)?.id === history.state.correction.operationId
      ? "Correct the rejected proposal (" + history.state.correction.hint + ") against the same measured build."
      : "Address the observed failures in " + current?.manifest.slice(0, 12) + " for " + failures?.join(", ") + ".",
    prediction: "Resolve each failure while preserving all other declared outcomes.",
  } : scenario(plan.projectId);
  if (!grant) throw new Error("Approve the plan before dispatch");
  if (current && !judging && plan.outcomeReview && schedule(root, history.state).reason === "call-limit") {
    throw new Error("Reserve enough calls for a repair and its independent review");
  }
  if (plan.project && plan.environmentId !== environment(plan.project.checks, plan.project.build)) throw new Error("Project environment drift");
  if (plan.modelLimit && (!grant.model || writer.kind !== managedWriter(plan).kind)) throw new Error("Model approval required");
  if (current && plan.writerId !== writer.kind + "-writer") throw new Error("Writer outside approved plan");
  if (receipts.some(receipt => checkReceipt(root, receipt, plan.inputDigest).missing.length)) {
    throw new Error("Recheck missing evidence before repair");
  }
  if (current && plan.project && writer.kind === "handoff" && schedule(root, history.state).step === "candidate") {
    preflightHandoff(plan, join(root, "input"), writer.directory);
  }
  const started = Date.now();
  // Leave a full observation window after a long proposal on multi-step sites.
  // The original grant, task deadline and reserve still bound the operation.
  const longWebEdit = current && !judging && plan.outcomeReview?.guidance &&
    plan.project?.checks.some(c => c.kind === "web");
  const windowMs = longWebEdit ? guidedWindow(plan.writable.length) + 150000 : plan.reviewPolicy && !step ? 300000 :
    plan.outcomeReview?.guidance ? 180000 : 120000;
  const limitMs = Math.min(windowMs, plan.budget.totalMs - spentMs - plan.budget.reserveMs, grant.expires - started);
  if ((step || current) && plan.modelLimit && limitMs <= 10000) throw new Error("Insufficient time for proposal and verification");
  const operation: Attempt = {
    id: randomUUID(), kind: step ?? (judging ? "judge" : current ? "candidate" : "baseline"), started, limitMs,
    hypothesis: judging ? "Check the user journey against the frozen questions." : step === "design" ? "Derive outcomes from the request and repository map."
      : step === "challenge" ? "Check for untested boundaries and regressions."
      : !current ? "Measure the unchanged input." : receipts.length > 1 && plan.modelLimit && !plan.project
      ? "A prior edit left a failed check. Reconsider the original event handler and error path." : spec.hypothesis,
    prediction: judging ? "Resolve each question from observed outcomes." : step ? "Define measurable cases before any edit." :
      current ? spec.prediction : "Record observed behavior before repair.",
  };
  const locked = await append(root, history, { type: "started", grant: grant.id, operation,
    paths: current && !judging ? [...plan.writable] : [] });
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error("Interrupted by operator"));
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  const timer = setTimeout(() => controller.abort(new Error("Time limit reached")), limitMs);
  // Pause and cancellation can arrive from another CLI process during a browser check.
  let polling = false;
  const monitor = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const now = (await load(root)).state;
      if (now.phase !== "running" || now.active?.id !== operation.id) cancel();
    } catch { cancel(); } finally { polling = false; }
  }, 500);
  let result;
  let elapsedMs: number;
  try {
    if (step) return await prepare(root, locked, operation, controller.signal);
    if (judging) return await judgeOutcome(root, locked, operation, controller.signal);
    result = await observe(root, locked, operation, writer, controller.signal);
    if (plan.modelLimit || plan.project) verifySources(root, { ...result, elapsedMs: Date.now() - started }, plan);
    controller.signal.throwIfAborted();
    elapsedMs = Date.now() - started;
    if (elapsedMs > limitMs) throw new Error("Time limit reached");
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0]! : "Execution failed";
    if (reason.includes("termination unconfirmed")) throw error;
    if (automatic && plan.outcomeReview?.guidance && operation.kind === "candidate" && !history.state.correction &&
        error instanceof ProposalError && !controller.signal.aborted) {
      const now = await load(root);
      if (!controller.signal.aborted && now.state.charges.some(c => c.attemptId === operation.id && c.status === "settled")) {
        const recorded = await recordEffect(root, { type: "stopped", operationId: operation.id, correction: error.code,
          elapsedMs: Date.now() - started, reason: error.message }, now);
        if (!controller.signal.aborted && recorded.state.correction) return recorded;
        throw error;
      }
    }
    await recordEffect(root, { type: "stopped", operationId: operation.id,
      elapsedMs: Date.now() - started, reason: reason || "Execution failed" });
    throw error;
  } finally {
    clearInterval(monitor);
    clearTimeout(timer);
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
  const receipt: Receipt = { ...result, elapsedMs,
    writer: current ? writer.kind : "none" };
  // A durable receipt can reconcile a crash between collection and the SQLite commit.
  const staged = join(root, operation.id, ".receipt-" + randomUUID());
  writeFileSync(staged, JSON.stringify(receipt), { flag: "wx", mode: 0o600, flush: true });
  renameSync(staged, join(root, operation.id, "receipt.json"));
  return recordEffect(root, { type: "received", receipt });
}

export async function recover(root: string, history: History, attemptId?: string) {
  // Only a recorded attempt can select a directory. Reading a delayed result
  // uses the original plan, even when a later revision has been approved.
  const stopped = history.state.stoppedAttempts?.find(s => s.operation.id === attemptId);
  const op = stopped?.operation ?? history.state.active;
  if (attemptId !== undefined && op?.id !== attemptId) throw new Error("Unknown recovery attempt");
  if (!op) return history;
  const plan = stopped?.plan ?? history.state.plan;
  const record = join(root, op.id, "receipt.json");
  if (!existsSync(record)) throw new Error("Effect unknown. No new action until independently reconciled.");
  describe(root, op.id + "/receipt.json");
  const receipt: Receipt = JSON.parse(readFileSync(record, "utf8"));
  receipt.review = parseReview(receipt.review);
  const patch = op.kind === "candidate" ? op.id + "/change.patch" : null;
  const files = receipt.artifacts.map(item => item.file);
  const sourceIds = new Set(receipt.artifacts.map(item => item.sourceId));
  if (receipt.review.task.attemptId !== op.id || receipt.review.task.candidateId !== op.id ||
      manifest(join(root, "input")) !== plan.inputDigest ||
      (!patch && receipt.manifest !== plan.inputDigest) ||
      receipt.patch !== patch || (patch && !files.includes(patch)) || !files.length ||
      new Set(files).size !== files.length ||
      receipt.artifacts.some(item => item.file === patch ? item.sourceId !== undefined :
        !item.file.startsWith(op.id + "/evidence/") || !item.sourceId) ||
      receipt.review.evidence.some(item => item.method !== "artifact" || !sourceIds.has(item.sourceId)) ||
      checkReceipt(root, receipt).missing.length || manifest(join(root, op.id, "build")) !== receipt.manifest ||
      (plan.project ? receipt.manifest : sha(readFileSync(join(root, op.id, "build/index.html")))) !== receipt.review.task.buildId) {
    throw new Error("Recovery evidence does not match the dispatch");
  }
  if (plan.modelLimit || plan.project) verifySources(root, receipt, plan);
  if (patch) {
    const temp = mkdtempSync(join(tmpdir(), "hecue-recovery-"));
    try {
      restorePatch(join(root, "input"), join(root, patch), join(temp, "build"), receipt.manifest, plan.writable);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
  return recordEffect(root, { type: "received", receipt }, history);
}

// Continue only across measured failures. A missing observation, interruption or unresolved
// charge returns control to the operator. No fixture repair is available on this path.
export async function executeManaged(root: string, initial: History, prepareOnly = false) {
  let history = initial;
  for (;;) {
    const { plan, grant } = history.state;
    if (!plan.modelLimit || !grant?.model) throw new Error("Approve a managed plan first");
    if (prepareOnly && !planningStep(plan)) return history;
    const decision = schedule(root, history.state);
    if (!prepareOnly && decision.reason === "missing-evidence") return restoreMissing(root, history);
    if (decision.step === "stop") return history;
    history = await perform(root, history, managedWriter(plan), true);
  }
}
