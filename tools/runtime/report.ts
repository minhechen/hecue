import { canRestore } from "./remeasure.ts";
import { judgeDownload } from "../project/download.ts";
import { checkComparison } from "./counterexample.ts";
import { copyFileSync, constants, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { allocationBalance, canFund, needsJudgment, planningStep, totals } from "@hecue/kernel";
import { outcomeLines } from "./outcomes.ts";
import { collect } from "./observe.ts";
import { parsePlan, parseReview } from "@hecue/contracts";
import { manifest, restorePatch, snapshot } from "../host/index.ts";
import { readReport } from "../sdk.ts";
import { checkReceipt, describe, sha } from "./evidence.ts";
import { fromRows, type History } from "./journal.ts";
import { verifySources } from "./sources.ts";
import { experienceAdvice } from "../project/experience.ts";
import { verifyProject } from "../project/observe.ts";
import { repairBrief } from "../project/repair.ts";
import type { Judgment } from "../project/judgment.ts";
import { judgeWeb, type WebReading } from "../project/browser.ts";

const outcomeInputs = [
  "The writer receives the request, shared files and dependency map for planning. Edits use the request, shared files, build settings, outcome categories, their status and applicable guidance.",
  "The reviewer receives the original scoped files, request, dependency map and initial case inputs without expected answers for coverage review.",
  "Outcome judgment uses the goal, frozen questions, case IDs, actions and inputs, measured results (including CLI, HTTP or SQLite excerpts), viewport sizes, observed messages, keyboard focus and layout findings, and up to eight final browser screenshots in PNG format (12 MiB total).",
  "The judgment call excludes source files, the patch and the writer's narrative.",
].join(" ");
const replayScope = "Reproduction repeats deterministic checks only. Verification checks the recorded reviewer input digest and citations. No model is called and no opinion is reproduced.";

function judgmentFor(quality: ReturnType<typeof verifyProject>): Judgment | undefined {
  return quality && "judgment" in quality ? quality.judgment : undefined;
}

// An observation on one build never directs a write on another. Keep advice
// separate from the decision and from the operator's current authorization.
function followUp(result: ReturnType<typeof checkReceipt>, review: ReturnType<typeof parseReview>) {
  return result.findings.flatMap(f => {
    if (f.status === "passed" || !f.required) return [];
    const rule = review.task.criteria.find(c => c.id === f.criterionId)!;
    const outcomes = new Set(review.evidence.filter(e => f.evidenceIds.includes(e.id)).map(e => e.outcome));
    const action = rule.method === "user-observation"
      ? f.status === "pending"
        ? "For a real study, recruit a fresh group with consent. This rehearsal accepts only synthetic records."
        : "Examine each first action, any assistance and the file behind each completion claim."
      : rule.method === "design-review"
      ? f.status === "failed" ? "Review the affected state and viewport before repeating the independent review."
        : outcomes.size > 1 ? "Request independent adjudication of the conflicting reviews."
        : "Obtain the outstanding review from an assigned reviewer independent of the writer."
      : f.status === "failed" ? "Compare the observed result and its source with the requirement, then retest the change."
        : "Retest this exact build with an eligible observer.";
    return [{ criterionId: rule.id, action }];
  });
}

export function report(root: string, history: History, bundled = false, advice: 0 | 1 | 2 = 2) {
  const legacyAdvice = advice === 0;
  const { state, digest, sequence, events } = history;
  const { plan, receipts, attempts, phase, active, grant, spentMs } = state;
  // Retain delayed evidence as a separate audit trail. It can never become
  // the latest build, a repair input or a decision for a later revision.
  const lateReceipts = state.stoppedAttempts?.flatMap(({ receipt, elapsedMs }) => {
    if (!receipt) return [];
    const { attemptId, buildId, revision } = receipt.review.task;
    return [{ attemptId, buildId, revision, chargedMs: elapsedMs, elapsedMs: receipt.elapsedMs,
      artifacts: receipt.artifacts, missing: checkReceipt(root, receipt).missing }];
  });
  let priorJudgment: Judgment | undefined;
  const builds = receipts.map((receipt, index) => {
    const checked = checkReceipt(root, receipt, bundled ? undefined : plan.inputDigest);
    const quality = plan.reviewPolicy && !checked.missing.length ? verifyProject(root, receipt, plan) : undefined;
    if (plan.outcomeReview && quality) {
      const judgment = judgmentFor(quality);
      const recorded = events.filter(event => event.type === "judged")
        .find(event => !event.supplement && event.review.task.attemptId === receipt.review.task.attemptId);
      if (recorded?.operationId !== judgment?.operationId || recorded?.uncertain !== judgment?.uncertain) {
        throw new Error("Journal and recorded outcome judgment disagree");
      }
    }
    const repair = quality && checked.status === "failed" && !judgmentFor(quality)?.uncertain
      ? repairBrief(root, plan, receipts.slice(0, index + 1), judgmentFor(quality), priorJudgment) : undefined;
    priorJudgment = judgmentFor(quality) ?? priorJudgment;
    return { ...receipt, ...checked, ...(quality && { quality }), ...(repair && { repair }),
      ...(advice === 2 && plan.mode === "rehearsal" && { followUp: followUp(checked, receipt.review) }) };
  });
  const local = plan.writerId === "local-writer";
  const allocation = allocationBalance(state);
  const meter = plan.modelLimit && { ...totals(state.charges), limit: plan.modelLimit, charges: state.charges,
    ...(allocation && { allocation }),
    ...(local && { providerFeeMicros: 0 }),
    recipient: local ? "Local llama.cpp (offline)" : "Codex via ChatGPT", inputs: plan.outcomeReview ? outcomeInputs +
      (plan.recheck ? " One inconclusive assessment may use an additional reviewer call with repeat and input-difference evidence." : "") +
      (plan.project?.checks.some(c => c.kind === "web" && c.download) ? " The reviewer receives download names, counts, sizes and digests." : "") +
      (plan.intent?.browserControls === "pressed-v1" ? " The reviewer also receives up to eight visible button names and their accessible pressed states per case." : "") :
      (plan.memory?.selection ? "Planning also receives one approved risk category. " : "") + (plan.intent
      ? "Planning uses the selected files, request and local dependency map. Review also sees the initial checks. Editing gets the request, shared files, build settings and outcome categories with their status."
      : plan.project
      ? "Only the listed shared files, request, public expectations and their outcomes."
      : "Bundled HTML and fixed failure descriptions only."),
    reservations: events.filter(e => e.type === "reserved") };
  const counterexample = state.counterexample && checkComparison(root, plan, state.counterexample);
  const last = builds.at(-1);
  const current = counterexample ? "failed" : last?.status ?? "pending";
  const nextStep = planningStep(plan) ?? (needsJudgment(state) ? "judge" : last ? "candidate" : "baseline");
  const incomplete = builds.some(build => build.missing.length);
  const next = active ? "Reconcile the active attempt before another dispatch."
    : phase === "canceled" ? "Inspect only. This task is canceled."
    : state.controlDiscrepancy ? state.controlDiscrepancy
    : meter && !meter.usageComplete ? "Usage is unresolved. Further model dispatch is blocked."
    : state.suspended ? "Resume explicitly before another dispatch."
    : incomplete && !bundled && canRestore(root, state) ? "Run automatic dispatch to remeasure the absent files on the same build."
    : incomplete ? "Restore the missing evidence or rerun in a new task."
    : meter?.limit.hardLimitMicros !== undefined ? "Hard currency caps are unavailable. Model dispatch is blocked."
    : current !== "passed" && phase !== "waiting" && !canFund(state, nextStep)
      ? "The internal allocation cannot cover the next operation and any required review. No new model call is allowed."
    : phase === "planning" ? "Review and approve the scoped plan."
    : current === "passed" && plan.project ? "Inspect the measured outcomes and export the verified project files."
    : current === "passed" ? "Inspect the synthetic result. Product acceptance remains open."
    : current === "pending" && last && !plan.outcomeReview ? "Collect the outstanding observations on this exact build."
    : meter && meter.calls >= meter.limit.maxCalls ? "Model call limit reached. Inspect the remaining checks."
    : meter?.limit.maxTokens && meter.totalTokens >= meter.limit.maxTokens ? "Token stop threshold reached."
    : plan.outcomeReview?.guidance && current === "failed" && state.builds >= plan.budget.maxBuilds
      ? "Build limit reached. Review the remaining failures."
    : phase === "waiting" ? "Resolve the interruption before resuming."
    : !legacyAdvice && phase === "ready" && plan.budget.totalMs - spentMs <= plan.budget.reserveMs
      ? "Execution budget exhausted. The remaining time is reserved for verification."
    : (plan.outcomeReview || (!legacyAdvice && meter && last)) && plan.budget.totalMs - spentMs - plan.budget.reserveMs <= 10000
      ? "Insufficient execution time remains for another model call."
    : plan.outcomeReview && meter && current === "failed" && meter.calls + 2 > meter.limit.maxCalls
      ? "The remaining call budget cannot cover both a repair and its independent review."
    : needsJudgment(state) ? "Run the independent outcome review on this exact build with execute."
    : plan.intent?.stage === "mapped" ? "Design acceptance checks and review omissions with prepare or execute."
    : plan.intent?.stage === "drafted" ? "Review the coverage with prepare or execute before measuring the baseline."
    : !last ? "Run a baseline on the frozen input."
    : state.builds >= plan.budget.maxBuilds ? "Build limit reached. Review the remaining failures."
    : "Review the failure before authorizing a repair.";
  return {
    protocolVersion: 1 as const, mode: plan.mode, taskId: plan.taskId, phase,
    suspended: state.suspended,
    status: phase === "canceled" || active || (incomplete && current === "passed") ? "pending" : current,
    delivery: current === "passed" && phase === "finished" && !incomplete
      ? plan.project ? "verified project scope" : "synthetic result" : "preview",
    ...(counterexample && { counterexample }),
    ...(state.remeasurements && { remeasurements: state.remeasurements }),
    releaseApproved: false, next, plan, builds, attempts, active, grant, sequence, digest,
    rules: "assessment-1", retention: plan.outcomeReview
      ? "Local copies of inputs, cases, images and judgments remain until removed. The managed execution scope lists data shared with Codex."
      : plan.project ? "Project inputs, cases and outputs remain local until removed."
      : "Local synthetic files remain until the operator removes them.",
    source: plan.outcomeReview ? "Request and discovered files with separate planning, coverage review, local exploration and evidence-based outcome judgment."
      : plan.intent ? "Request and discovered files with separately generated acceptance and review cases."
      : plan.project ? "Operator-selected files and independent project checks."
      : "Bundled example. Criteria and limits are proposed by the selected scenario.",
    ...(meter && { meter }),
    ...(plan.outcomeReview?.guidance && { execution: {
      attemptedEdits: state.builds, measuredEdits: builds.filter(b => b.patch).length,
      acceptedEdit: !incomplete && phase === "finished" && last?.patch ? state.builds : null,
      automaticCorrections: state.correction ? [state.correction] : [],
      operatorEvents: events.filter(e => ["paused", "resumed", "revoked", "extended", "revised"].includes(e.type)).length,
    } }),
    ...(plan.outcomeReview && { reproduction: replayScope }),
    cost: { candidateCount: state.builds, spentMs, reservedMs: plan.budget.reserveMs,
      remainingMs: Math.max(0, plan.budget.totalMs - spentMs), humanWaitMs: null,
      modelCost: plan.writerId === "fixture-writer" ? 0 : null },
    interruptions: events.filter(e => e.type === "stopped"),
    ...(lateReceipts?.length && { lateReceipts }),
    revisions: events.filter(e => e.type === "revised"),
  };
}

type Report = ReturnType<typeof report>;

// These are model-authored comments. Keep quoted prose on one line in the
// terminal and inert in Markdown. JSON retains the full verified record.
function quoted(value: string, markdown: boolean) {
  const plain = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim();
  return markdown ? "`" + plain.replaceAll("`", "'") + "`" : plain;
}

function allocationLines(r: Report) {
  const funds = r.meter?.allocation;
  return funds ? ["Internal allocation · " + funds.committedMicros + " of " + funds.limitMicros +
    " USD micros committed including overhead · " + funds.remainingMicros +
    " remaining. The provider bill is separate.", ""] : [];
}

function independentLines(r: Report, markdown = false) {
  const models = r.plan.outcomeReview;
  if (!models) return [];
  const { questions, explorations, questionSources } = r.plan.intent!;
  const lines = [
    "Writer " + models.writer + " · initial design and edits",
    "Reviewer " + models.reviewer + " · coverage review and outcome judgment",
    "The reviewer assesses the overall goal and each frozen question against the sampled evidence.",
  ];
  if (!markdown) lines.push("Data scope · " + r.meter!.inputs);
  for (const check of r.plan.project!.checks) {
    if (check.kind === "module" && check.referenceArguments !== undefined) {
      lines.push("Original output comparison · " + check.id + " · " + quoted(check.entry + " / " + check.exportName, markdown));
    }
  }
  for (const [i, question] of (questions ?? []).entries()) {
    lines.push("Frozen question " + (i + 1) + " · " + quoted(question, markdown) +
      (questionSources ? " · required evidence " + questionSources[i] : ""));
  }
  if (explorations && !explorations.length) lines.push("No additional local explorations applied.");
  for (const item of explorations ?? []) {
    lines.push("Exploration " + item.id + " · " + item.kind + " · " + quoted(item.reason, markdown));
  }
  return lines;
}

function repairLines(build: Report["builds"][number]) {
  const { repair } = build;
  if (!repair) return [];
  return ["Repair guidance · " + repair.strategy, ...repair.signals.map(s =>
    [s.change, s.context, s.symptom, s.cause].filter(Boolean).join(" · ")), ...repair.actions];
}

function executionLines(r: Report) {
  if (!r.execution) return [];
  const { attemptedEdits, measuredEdits, operatorEvents, automaticCorrections } = r.execution;
  return ["Edit attempts " + attemptedEdits + " · measured edits " + measuredEdits +
    " · operator events " + operatorEvents, ...automaticCorrections.map(c => "Automatic proposal correction · " + c.hint)];
}

function delayedLines(r: Report) {
  return (r.lateReceipts ?? []).map(item =>
    "Late receipt for stopped attempt " + item.attemptId + " · revision " + item.revision +
    " · " + item.chargedMs + " ms already charged · archived separately" +
    (item.missing.length ? " · " + item.missing.length + " unavailable files" : ""));
}

function judgmentLines(build: Report["builds"][number], markdown = false) {
  const judgment = judgmentFor(build.quality);
  const prior = build.preliminary ? ["Initial judgment inconclusive · " + build.preliminary.artifact.file +
    " · same build retained for independent reassessment"] : [];
  if (!judgment) return prior;
  const status = judgment.uncertain ? "inconclusive" :
    judgment.findings.every(f => f.finding === "met") ? "met" : "violated";
  const lines = [...prior, "Independent outcome review · " + judgment.model + " · " + status];
  for (const { caseId, frame } of judgment.images ?? []) {
    lines.push("Review image " + frame + " · " + caseId + ".png");
  }
  if (judgment.uncertain && judgment.findings.every(f => f.finding !== "insufficient")) {
    lines.push(judgment.images ? "Evidence coverage was incomplete. Check required case citations and viewport coverage."
      : "Evidence coverage was incomplete. Inspect the overall finding's citations across viewport widths.");
  }
  for (const item of judgment.findings) {
    lines.push(quoted(item.question, markdown) + " · " + item.finding + " · " + quoted(item.focus, markdown) +
      (item.evidence.length ? " · evidence " + quoted(item.evidence.join(", "), markdown) : ""));
    if (markdown) lines.push("Observation · " + quoted(item.observation, true));
  }
  return lines;
}

// Local guidance only. Never copy page output, action inputs or selectors into
// the terminal, writer feedback, recorded verdict or a new report field here.
function webIssue(root: string, plan: Report["plan"], build: Report["builds"][number], id: string) {
  const check = plan.project?.checks.find(c => c.id === id);
  if (check?.kind !== "web" || build.missing.length) return;
  const file = build.attemptId + "/evidence/" + id + ".json";
  const artifact = build.artifacts.find(a => a.file === file);
  try {
    if (!artifact || describe(root, file).sha256 !== artifact.sha256) return;
    const { reading } = JSON.parse(readFileSync(join(root, file), "utf8")) as { reading: WebReading };
    if (judgeWeb(check, reading)) return;
    const parts: string[] = [];
    if (reading.buttonDisabled) parts.push("Named button was disabled");
    if (reading.failure === "entry") parts.push("Page did not open");
    if (reading.failure === "action") parts.push("Step " + (reading.completed + 1) + "/" + check.actions.length +
      " (" + check.actions[reading.completed]!.action + ") did not complete");
    if (reading.failure === "assertion") parts.push("No stable " + check.assertion.property + " reading");
    if (!reading.failure && reading.actual !== check.assertion.equals) parts.push("Unexpected " + check.assertion.property);
    const capture = reading.download;
    if (check.download && capture && !judgeDownload(check.download, capture)) {
      parts.push(capture.count !== 1 ? "Expected one download, observed " + capture.count
        : capture.early ? "Download or retry occurred too early"
        : !capture.file ? "Downloaded bytes unavailable"
        : capture.file.name !== check.download.name ? "Unexpected download name"
        : "source" in check.download && capture.requests !== (check.download.failFirst ? 2 : 1)
          ? "Unexpected source request count" : "Unexpected downloaded bytes");
    }
    if (reading.errors) parts.push(reading.errors + " browser error(s)");
    if (reading.blockedRequests) parts.push(reading.blockedRequests + " blocked request(s)");
    return parts.join(" · ") + ". See " + file;
  } catch { return; } // Missing or changed evidence is handled by the receipt checks.
}

function qualityLines(build: Report["builds"][number]) {
  const q = build.quality;
  if (!q) return [];
  const lines = ["Review (" + q.policy + ") · experience " + q.experience +
    (q.otherUnconfirmed ? " · target sensitivity " : " · acceptance ") + q.acceptance];
  if (q.otherUnconfirmed?.length) lines.push("Other cases without a demonstrated distinction · " + q.otherUnconfirmed.join(", "));
  for (const c of q.cases) {
    lines.push(c.id + " · " + c.sensitivity + c.trials.map(t => " · " + t.kind + " " + t.outcome).join(""));
    const shown = new Set<string>();
    for (const f of c.findings) {
      if (shown.has(f.code)) continue;
      shown.add(f.code);
      lines.push(c.width + "px · step " + f.step + " · " + f.code + " · observed " + f.actual + ", expected " + f.expected);
    }
    if (c.screenshotStep !== null) lines.push("Frame at step " + c.screenshotStep + " · " + c.id + ".review.png");
  }
  if (q.needsReview.length) lines.push("Check " + q.needsReview.join(", ") +
    " against an observable change or a known faulty version. An unchanged result may be intentional.");
  return lines;
}

export function summary(r: Report, root?: string) {
  const lines = [
    r.taskId + " · " + r.status.toUpperCase() + " · " + r.delivery,
    r.plan.request, ...outcomeLines(r), "",
  ];
  if (r.plan.memory) {
    const { scope, selection } = r.plan.memory;
    lines.push("Memory scope · " + [scope.projectId, scope.version, scope.category].join(" / "));
    if (selection) lines.push("Lesson " + selection.id + " · revision " + selection.generation + " · " +
      (r.plan.intent?.lessonDecision ?? "selected for planning"));
  }
  for (const item of r.remeasurements ?? []) lines.push(item.matched ?
    "Remeasurement matched the original evidence." : "Remeasurement failed. Delivery remains blocked.");
  if (r.counterexample) lines.push("Confirmed escape · " + r.counterexample.criterionId + " · " +
    quoted(r.counterexample.reason, false));
  if (r.plan.intent) {
    const { intent, project } = r.plan;
    lines.push("Acceptance " + intent.stage + " · " + intent.primaryCount + " initial · " +
      (intent.categories.length - intent.primaryCount) + " additional",
      "Entries " + intent.entries.map(e => e.kind + " " + e.path).join(", "),
      "Shared " + project!.share.join(", "), "Editable " + r.plan.writable.join(", "));
    if (project!.build) lines.push("Build " + project!.build.entry + " → " + project!.build.output);
    lines.push(...independentLines(r));
    for (const warning of intent.warnings) lines.push("  " + warning);
    for (const note of intent.assumptions) lines.push("  Assumption · " + note);
    for (const risk of intent.risks) lines.push("  Review · " + risk);
    if (!r.builds.length) for (const criterion of r.plan.criteria) lines.push("  " + criterion.id + "  " + criterion.expectation);
    lines.push("");
  }
  const stopped = r.interruptions.at(-1);
  if (r.phase === "waiting" && stopped && stopped.operationId === r.attempts.at(-1)?.id) {
    lines.push("Stopped · " + stopped.reason, "");
  }
  for (const [i, build] of r.builds.entries()) {
    lines.push((i === 0 ? "Baseline" : "Candidate " + i) + "  " + build.buildId.slice(0, 12));
    for (const finding of build.findings) {
      const rule = r.plan.criteria.find(item => item.id === finding.criterionId)!;
      lines.push("  " + rule.id + "  " + finding.status.padEnd(8) + "  " + rule.expectation);
      if (build.followUp) {
        if (finding.status !== "passed") lines.push("    " + finding.reason);
        for (const source of build.review.evidence.filter(e => e.criterionId === rule.id)) {
          const excluded = build.excluded.find(e => e.id === source.id);
          if (excluded) lines.push("    Excluded " + source.id + " · " + excluded.reason);
          else if (finding.evidenceIds.includes(source.id) && (finding.status !== "passed" || rule.method === "design-review")) {
            lines.push("    " + source.id + " · " + quoted(source.detail, false));
          }
        }
        const advice = build.followUp.find(item => item.criterionId === rule.id);
        if (advice) lines.push("    " + advice.action);
      } else if (finding.status === "failed") {
        const source = build.review.evidence.find(e => finding.evidenceIds.includes(e.id) && e.outcome === "violated");
        if (source) lines.push("                " + ((root && webIssue(root, r.plan, build, rule.id)) ||
          source.detail.split(", digest")[0]!.slice(0, 150)));
      }
    }
    for (const line of qualityLines(build)) lines.push("  " + line);
    for (const line of repairLines(build)) lines.push("  " + line);
    for (const line of judgmentLines(build)) lines.push("  " + line);
    const issues = new Set(build.quality?.cases.flatMap(c => c.findings.map(f => f.code)));
    for (const code of issues) lines.push("  " + experienceAdvice[code]);
    if (build.missing.length) lines.push("  Unavailable files · " + build.missing.join(", "));
    lines.push("");
  }
  lines.push(...executionLines(r), ...delayedLines(r));
  if (r.meter) lines.push("Model invocations " + r.meter.calls + "/" + r.meter.limit.maxCalls +
    " · measured tokens " + r.meter.totalTokens + " · unresolved " + (r.meter.unknown + r.meter.reserved) +
    (r.plan.writerId === "local-writer" ? " · offline, compute cost unknown" : " · monetary charge unavailable"), "");
  lines.push(...allocationLines(r));
  if (r.reproduction) lines.push(r.reproduction, "");
  lines.push(r.next, r.plan.project ? "Only the declared checks were evaluated. Release approval remains open."
    : "Synthetic rehearsal only. Release approval remains open.");
  return lines.join("\n");
}

function markdown(r: Report) {
  const lines = [
    "# " + r.taskId + " · " + r.delivery, "", r.plan.request, "",
    "**" + r.status.toUpperCase() + "** · " + r.next, "",
    r.plan.project ? "Only declared outcomes were measured. This report does not approve a release."
      : "Only synthetic examples were evaluated. No release or participant result is implied.", "",
    "## Scope and cost", "",
    "- Project " + r.plan.projectId + ", revision " + r.plan.revision + ", environment " + r.plan.environmentId,
    "- Input `" + r.plan.inputDigest + "`",
    "- Writer " + r.plan.writerId + ", permitted files " + r.plan.writable.join(", "),
    "- Grant " + (r.grant ? r.grant.id + ", expires " + new Date(r.grant.expires).toISOString() : "inactive"),
    "- " + r.cost.candidateCount + (r.cost.candidateCount === 1 ? " candidate, " : " candidates, ") + r.cost.spentMs + " ms active, " +
      r.cost.remainingMs + " ms left including " + r.cost.reservedMs + " ms reserved",
    "- Model cost " + (r.cost.modelCost === null ? "unknown" : "zero for the fixture writer") + ". Human wait unmeasured.",
    "- " + r.retention, ...delayedLines(r).map(line => "- " + line), "",
  ];
  if (r.counterexample) lines.push("## Confirmed counterexample", "",
    quoted(r.counterexample.actor, true) + " confirmed a defect in " + r.counterexample.criterionId +
    " on build " + r.counterexample.rejected + ".", "", quoted(r.counterexample.reason, true), "",
    "[Comparison evidence](" + r.counterexample.artifacts[0]!.file + ")", "");
  if (r.plan.intent) {
    const scope = r.plan.intent;
    lines.push("## Acceptance design", "",
      "The first pass defined " + scope.primaryCount + " checks. " +
      (r.plan.outcomeReview ? "Coverage review and local exploration added " : "The separate review added ") +
      (scope.categories.length - scope.primaryCount) + " checks before execution.", "",
      "### Assumptions", "", ...scope.assumptions.map(text => "- " + text), "",
      "### Gaps identified by review", "", ...scope.risks.map(text => "- " + text), "",
      ...r.plan.project!.checks.map((c, i) => "- " + c.id + " (" + scope.categories[i] + ") " + c.expectation), "");
    if (r.plan.outcomeReview) lines.push("### Independent review plan", "",
      ...independentLines(r, true).map(line => "- " + line), "");
  }
  if (r.plan.project?.build) {
    const build = r.plan.project.build;
    lines.push("## Build", "", "Bundle \`" + build.entry + "\` into \`" + build.output +
      "\` for " + build.platform + " using " + build.format + ". The patch contains the original source changes.", "");
  }
  if (r.meter) lines.push("## Managed execution", "",
    r.meter.recipient + ". " + r.meter.inputs,
    "Invocations " + r.meter.calls + " of " + r.meter.limit.maxCalls + ". Known input tokens " +
      r.meter.inputTokens + ", output tokens " + r.meter.outputTokens + ". Unknown calls " + r.meter.unknown + ".",
    r.plan.writerId === "local-writer" ? "No provider fee. Local compute cost is unknown. Usage counts evaluated tokens."
      : "The account charge is unavailable. Usage includes unsuccessful edits.", "");
  lines.push(...allocationLines(r));
  if (r.execution) lines.push(...executionLines(r), "");
  for (const [i, build] of r.builds.entries()) {
    const attempt = r.attempts.find(a => a.id === build.attemptId)!;
    lines.push("## " + (i ? "Candidate " + i : "Baseline") + " · " + build.status, "",
      "Build `" + build.buildId + "` · recorded " + build.historicalStatus, "",
      attempt.hypothesis + " " + attempt.prediction, "");
    if (build.quality) lines.push(...qualityLines(build).map(line => "- " + line), "");
    if (build.repair) lines.push(...repairLines(build).map(line => "- " + line), "");
    const judgment = judgmentLines(build, true);
    if (judgment.length) lines.push(...judgment.map(line => "- " + line), "");
    if (build.patch) lines.push("[Scoped patch](" + build.patch + ")", "");
    for (const item of build.findings) {
      const rule = r.plan.criteria.find(rule => rule.id === item.criterionId)!;
      lines.push("### " + rule.id + " · " + item.status, "", rule.expectation + " " + item.reason, "");
      const action = build.followUp?.find(a => a.criterionId === rule.id);
      if (action) lines.push(action.action, "");
      for (const e of build.review.evidence.filter(e => e.criterionId === rule.id)) {
        const excluded = build.excluded.find(item => item.id === e.id);
        if (build.followUp && excluded) {
          lines.push("Excluded " + e.id + " · " + excluded.reason, "");
          continue;
        }
        lines.push(build.followUp ? quoted(e.detail, true) : e.detail, "", ...build.artifacts.filter(a => a.sourceId === e.sourceId).map(a =>
          build.missing.includes(a.file) ? "- Missing " + a.file : "- [" + basename(a.file) + "](" + a.file + ")"), "");
      }
    }
  }
  lines.push("## Reproduction", "", "Use the matching Hecue 0.0.1 CLI with a trusted local bundle.",
    "Run `hecue verify BUNDLE` to check files and reconstruct each patch without opening a browser.",
    r.plan.outcomeReview ? "Run `hecue reproduce BUNDLE NEW_DIRECTORY` to execute trusted project code. " + replayScope
      : r.plan.project ? "Run `hecue reproduce BUNDLE NEW_DIRECTORY` to execute trusted project code and repeat each check."
      : "Run `hecue reproduce BUNDLE NEW_DIRECTORY` to collect fresh Chromium observations for every build.",
    "This does not carry over human judgments. See [report.json](report.json) and [manifest.json](manifest.json).", "");
  return lines.join("\n");
}

function bundleInputs(plan: Report["plan"]) {
  return ["journal.json", "report.json", "REPORT.md",
    ...(plan.project?.files ?? ["index.html"]).map(name => "input/" + name)];
}

export function exportBundle(root: string, history: History, destination: string, approved: boolean) {
  const data = report(root, history);
  if (!approved || !data.grant || data.grant.expires <= Date.now() || data.active || !data.builds.length) {
    throw new Error("Export requires an approved destination, valid task grant and settled evidence");
  }
  const dest = join(realpathSync(dirname(resolve(destination))), basename(resolve(destination)));
  if (dest.startsWith(realpathSync(root) + sep)) throw new Error("Choose a destination outside the task");
  const input = join(root, "input");
  if (manifest(input) !== data.plan.inputDigest) throw new Error("Input drift");
  mkdirSync(dest, { mode: 0o700 });
  // Commit the index last. A partial copy is never a verifiable bundle.
  const files = bundleInputs(data.plan);
  if (snapshot(input, join(dest, "input")) !== data.plan.inputDigest) throw new Error("Snapshot drift");
  for (const build of [...data.builds, ...(data.lateReceipts ?? []), ...(data.counterexample ? [data.counterexample] : [])]) {
    for (const a of build.artifacts) {
      if (build.missing.includes(a.file)) continue;
      const file = join(dest, a.file);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      copyFileSync(join(root, a.file), file, constants.COPYFILE_EXCL);
      if (describe(dest, a.file).sha256 !== a.sha256) throw new Error("Evidence drift");
      files.push(a.file);
    }
  }
  const write = (name: string, body: string) => writeFileSync(join(dest, name), body, { flag: "wx", mode: 0o600 });
  write("journal.json", JSON.stringify(history.rows) + "\n");
  write("report.json", JSON.stringify(data, null, 2) + "\n");
  write("REPORT.md", markdown(data));
  write("manifest.json", JSON.stringify({
    protocolVersion: 1, mode: data.mode, framework: "0.0.1", rules: data.rules, stopAdvice: 2,
    node: process.version, platform: process.platform, arch: process.arch,
    environmentId: data.plan.environmentId, files: files.map(file => describe(dest, file)),
  }, null, 2) + "\n");
  return { destination, delivery: data.delivery, status: data.status, manifest: describe(dest, "manifest.json").sha256 };
}

function readBundle(dir: string): Report {
  const json = (file: string) => {
    describe(dir, file);
    return JSON.parse(readFileSync(join(dir, file), "utf8"));
  };
  const index = json("manifest.json");
  if (index.protocolVersion !== 1 || index.rules !== "assessment-1" || !["rehearsal", "project"].includes(index.mode) ||
      index.framework !== "0.0.1" || (index.stopAdvice !== undefined && index.stopAdvice !== 1 && index.stopAdvice !== 2)) throw new Error("Unsupported bundle");
  const checked = new Set<string>();
  for (const entry of index.files) {
    if (checked.has(entry.file) || !isDeepStrictEqual(describe(dir, entry.file), entry)) throw new Error("Bundle file drift");
    checked.add(entry.file);
  }
  const data: Report = json("report.json");
  readReport(data);
  const history = fromRows(json("journal.json"));
  // Preserve the original wording when verifying older, byte-bound reports.
  const expected = report(dir, history, true, index.stopAdvice ?? 0);
  if (!isDeepStrictEqual(data, expected) || readFileSync(join(dir, "REPORT.md"), "utf8") !== markdown(expected)) {
    throw new Error("Report differs from the recorded observations and decisions");
  }
  const plan = parsePlan(data.plan);
  if (data.mode !== index.mode || bundleInputs(plan).some(file => !checked.has(file)) ||
      !data.builds.length || data.rules !== index.rules || plan.taskId !== data.taskId ||
      plan.environmentId !== index.environmentId || manifest(join(dir, "input")) !== plan.inputDigest) {
    throw new Error("Incomplete bundle or input drift");
  }
  if (data.counterexample && (data.counterexample.missing.length || data.counterexample.artifacts.some(a => !checked.has(a.file)))) {
    throw new Error("Incomplete counterexample evidence");
  }
  for (const late of data.lateReceipts ?? []) {
    if (late.artifacts.some(a => !late.missing.includes(a.file) && !checked.has(a.file))) {
      throw new Error("Unindexed late evidence");
    }
  }
  for (const [i, build] of data.builds.entries()) {
    const review = parseReview(build.review);
    const actual = checkReceipt(dir, { ...build, review });
    if (build.missing.length || actual.missing.length || actual.status !== build.status ||
        actual.buildId !== build.buildId || actual.taskId !== data.taskId ||
        actual.projectId !== plan.projectId || actual.revision !== plan.revision ||
        actual.environmentId !== plan.environmentId || actual.attemptId !== build.attemptId ||
        JSON.stringify(review.task.criteria) !== JSON.stringify(plan.criteria) ||
        build.artifacts.some(a => !checked.has(a.file)) ||
        (i === 0 ? build.patch !== null : !build.patch || !checked.has(build.patch))) {
      throw new Error("Incomplete evidence or inconsistent decision");
    }
    verifySources(dir, build, plan);
  }
  return data;
}

function freshOutput(dir: string, destination: string) {
  const out = join(realpathSync(dirname(resolve(destination))), basename(resolve(destination)));
  if (out.startsWith(realpathSync(dir) + sep) || lstatSync(out, { throwIfNoEntry: false })) {
    throw new Error("Use a fresh directory outside the bundle");
  }
  return out;
}

export async function verifyBundle(dir: string, destination?: string, restoreOnly = false) {
  const data = readBundle(dir);
  const input = join(dir, "input");
  if (restoreOnly && (!destination || !data.plan.project || data.status !== "passed" ||
      data.phase !== "finished" || data.meter?.usageComplete === false)) {
    throw new Error("Restore requires a passing project bundle");
  }
  const out = destination && freshOutput(dir, destination);
  const reproduce = out && !restoreOnly;
  const temp = reproduce ? out : mkdtempSync(join(restoreOnly && out ? dirname(out) : tmpdir(), ".hecue-verify-"));
  if (reproduce) mkdirSync(temp, { mode: 0o700 });
  try {
    const results = [];
    for (const [i, build] of data.builds.entries()) {
      const work = join(temp, "build-" + i);
      if (build.patch) restorePatch(input, join(dir, build.patch), work, build.manifest, data.plan.writable);
      else snapshot(input, work);
      if (manifest(work) !== build.manifest ||
          (data.plan.project ? build.manifest : sha(readFileSync(join(work, "index.html")))) !== build.buildId) {
        throw new Error("Build drift");
      }
      const fresh = [];
      if (reproduce) {
        // collect runs the observers only. A recorded design review has no
        // deterministic counterpart and must never appear among fresh results.
        // Only the control location and enabled instruments pass to the
        // observer. All dimensions, outcomes and readings must match afresh.
        const sampling = new Map(build.quality?.cases.map(({ id, findings }) => {
          const file = join(dir, build.attemptId, "evidence", id + ".json");
          return [id, { targets: findings.map(({ step, code, target }) => ({ step, code, target })),
            journey: Object.hasOwn(JSON.parse(readFileSync(file, "utf8")), "journey") }];
        }));
        const observations = await collect(data.plan, work, join(temp, "evidence-" + i), build.buildId,
          AbortSignal.timeout(data.plan.reviewPolicy ? 300000 : 120000), sampling, input);
        const expected = build.review.evidence.filter(item => item.method === "artifact");
        if (manifest(work) !== build.manifest || observations.length !== expected.length || !observations.every(item =>
          expected.some(e => e.criterionId === item.criterionId && e.outcome === item.outcome))) {
          throw new Error("Fresh observations disagree with the delivery");
        }
        if (data.plan.project) {
          for (const { criterionId } of observations) {
            const record = criterionId + ".json";
            const original = join(dir, build.attemptId, "evidence", record);
            const repeated = join(temp, "evidence-" + i, record);
            const recorded = JSON.parse(readFileSync(original, "utf8"));
            const measured = JSON.parse(readFileSync(repeated, "utf8"));
            if (!isDeepStrictEqual(recorded, measured)) {
              throw new Error("Fresh project reading differs for " + criterionId);
            }
          }
        }
        for (const { criterionId, outcome } of observations) fresh.push({ criterionId, outcome });
      }
      results.push({ buildId: build.buildId, restored: true, fresh });
    }
    const scope = data.plan.outcomeReview ? { modelCalls: 0, reproduction: replayScope } : {};
    if (restoreOnly && out) {
      const last = results.length - 1;
      renameSync(join(temp, "build-" + last), freshOutput(dir, out));
      return { mode: data.mode, taskId: data.taskId, results, ...scope, buildId: results[last]!.buildId, destination: out };
    }
    return { mode: data.mode, taskId: data.taskId, results, ...scope };
  } finally {
    if (!reproduce) rmSync(temp, { recursive: true, force: true });
  }
}
