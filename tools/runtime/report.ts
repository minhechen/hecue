import { copyFileSync, constants, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { totals } from "@hecue/kernel";
import { collect } from "./observe.ts";
import { parsePlan, parseReview } from "@hecue/contracts";
import { manifest, restorePatch, snapshot } from "../host/index.ts";
import { readReport } from "../sdk.ts";
import { checkReceipt, describe, sha } from "./evidence.ts";
import { fromRows, type History } from "./journal.ts";
import { verifySources } from "./sources.ts";
import { judgeWeb, type WebReading } from "../project/browser.ts";

export function report(root: string, history: History, bundled = false) {
  const { state, digest, sequence, events } = history;
  const { plan, receipts, attempts, phase, active, grant, spentMs } = state;
  const builds = receipts.map(receipt => ({
    ...receipt, ...checkReceipt(root, receipt, bundled ? undefined : plan.inputDigest),
  }));
  const local = plan.writerId === "local-writer";
  const meter = plan.modelLimit && { ...totals(state.charges), limit: plan.modelLimit, charges: state.charges,
    ...(local && { providerFeeMicros: 0 }),
    recipient: local ? "Local llama.cpp (offline)" : "Codex via ChatGPT", inputs: (plan.memory?.selection ? "Planning also receives one approved risk category. " : "") + (plan.intent
      ? "Planning uses the selected files, request and local dependency map. Review also sees the initial checks. Editing gets the request, shared files, build settings and outcome categories with their status."
      : plan.project
      ? "Only the listed shared files, request, public expectations and their outcomes."
      : "Bundled HTML and fixed failure descriptions only."),
    reservations: events.filter(e => e.type === "reserved") };
  const last = builds.at(-1);
  const current = last?.status ?? "pending";
  const incomplete = builds.some(build => build.missing.length);
  const next = active ? "Reconcile the active attempt before another dispatch."
    : phase === "canceled" ? "Inspect only. This task is canceled."
    : state.controlDiscrepancy ? state.controlDiscrepancy
    : meter && !meter.usageComplete ? "Usage is unresolved. Further model dispatch is blocked."
    : state.suspended ? "Resume explicitly before another dispatch."
    : incomplete ? "Restore the missing evidence or rerun in a new task."
    : meter?.limit.hardLimitMicros !== undefined ? "Hard currency caps are unavailable. Model dispatch is blocked."
    : phase === "planning" ? "Review and approve the scoped plan."
    : current === "passed" && plan.project ? "Inspect the measured outcomes and export the verified project files."
    : current === "passed" ? "Inspect the synthetic result. Product acceptance remains open."
    : current === "pending" && last ? "Collect the outstanding observations on this exact build."
    : meter && meter.calls >= meter.limit.maxCalls ? "Model call limit reached. Inspect the remaining checks."
    : meter?.limit.maxTokens && meter.totalTokens >= meter.limit.maxTokens ? "Token stop threshold reached."
    : phase === "waiting" ? "Resolve the interruption before resuming."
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
    releaseApproved: false, next, plan, builds, attempts, active, grant, sequence, digest,
    rules: "assessment-1", retention: plan.project ? "Project inputs, cases and outputs remain local until removed."
      : "Local synthetic files remain until the operator removes them.",
    source: plan.intent ? "Request and discovered files with separately generated acceptance and review cases."
      : plan.project ? "Operator-selected files and independent project checks."
      : "Bundled example. Criteria and limits are proposed by the selected scenario.",
    ...(meter && { meter }),
    cost: { candidateCount: state.builds, spentMs, reservedMs: plan.budget.reserveMs,
      remainingMs: Math.max(0, plan.budget.totalMs - spentMs), humanWaitMs: null,
      modelCost: plan.writerId === "fixture-writer" ? 0 : null },
    interruptions: events.filter(e => e.type === "stopped"),
    revisions: events.filter(e => e.type === "revised"),
  };
}

type Report = ReturnType<typeof report>;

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
    if (reading.failure === "entry") parts.push("Page did not open");
    if (reading.failure === "action") parts.push("Step " + (reading.completed + 1) + "/" + check.actions.length +
      " (" + check.actions[reading.completed]!.action + ") did not complete");
    if (reading.failure === "assertion") parts.push("No stable " + check.assertion.property + " reading");
    if (!reading.failure && reading.actual !== check.assertion.equals) parts.push("Unexpected " + check.assertion.property);
    if (reading.errors) parts.push(reading.errors + " browser error(s)");
    if (reading.blockedRequests) parts.push(reading.blockedRequests + " blocked request(s)");
    return parts.join(" · ") + ". See " + file;
  } catch { return; } // Missing or changed evidence is handled by the receipt checks.
}

export function summary(r: Report, root?: string) {
  const lines = [
    r.taskId + " · " + r.status.toUpperCase() + " · " + r.delivery,
    r.plan.request, "",
  ];
  if (r.plan.memory) {
    const { scope, selection } = r.plan.memory;
    lines.push("Memory scope · " + [scope.projectId, scope.version, scope.category].join(" / "));
    if (selection) lines.push("Lesson " + selection.id + " · revision " + selection.generation + " · " +
      (r.plan.intent?.lessonDecision ?? "selected for planning"));
  }
  if (r.plan.intent) {
    const { intent, project } = r.plan;
    lines.push("Acceptance " + intent.stage + " · " + intent.primaryCount + " initial · " +
      (intent.categories.length - intent.primaryCount) + " additional",
      "Entries " + intent.entries.map(e => e.kind + " " + e.path).join(", "),
      "Shared " + project!.share.join(", "), "Editable " + r.plan.writable.join(", "));
    if (project!.build) lines.push("Build " + project!.build.entry + " → " + project!.build.output);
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
      if (finding.status === "failed") {
        const source = build.review.evidence.find(e => e.criterionId === rule.id && e.outcome === "violated");
        if (source) lines.push("                " + ((root && webIssue(root, r.plan, build, rule.id)) ||
          source.detail.split(", digest")[0]!.slice(0, 150)));
      }
    }
    if (build.missing.length) lines.push("  Unavailable files · " + build.missing.join(", "));
    lines.push("");
  }
  if (r.meter) lines.push("Model invocations " + r.meter.calls + "/" + r.meter.limit.maxCalls +
    " · measured tokens " + r.meter.totalTokens + " · unresolved " + (r.meter.unknown + r.meter.reserved) +
    (r.plan.writerId === "local-writer" ? " · offline, compute cost unknown" : " · monetary charge unavailable"), "");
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
    "- " + r.retention, "",
  ];
  if (r.plan.intent) {
    const scope = r.plan.intent;
    lines.push("## Acceptance design", "",
      "The first pass defined " + scope.primaryCount + " checks. The separate review added " +
      (scope.categories.length - scope.primaryCount) + " checks before execution.", "",
      "### Assumptions", "", ...scope.assumptions.map(text => "- " + text), "",
      "### Gaps identified by review", "", ...scope.risks.map(text => "- " + text), "",
      ...r.plan.project!.checks.map((c, i) => "- " + c.id + " (" + scope.categories[i] + ") " + c.expectation), "");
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
  for (const [i, build] of r.builds.entries()) {
    const attempt = r.attempts.find(a => a.id === build.attemptId)!;
    lines.push("## " + (i ? "Candidate " + i : "Baseline") + " · " + build.status, "",
      "Build `" + build.buildId + "` · recorded " + build.historicalStatus, "",
      attempt.hypothesis + " " + attempt.prediction, "");
    if (build.patch) lines.push("[Scoped patch](" + build.patch + ")", "");
    for (const item of build.findings) {
      const rule = r.plan.criteria.find(rule => rule.id === item.criterionId)!;
      lines.push("### " + rule.id + " · " + item.status, "", rule.expectation + " " + item.reason, "");
      for (const e of build.review.evidence.filter(e => e.criterionId === rule.id)) {
        lines.push(e.detail, "", ...build.artifacts.filter(a => a.sourceId === e.sourceId).map(a =>
          build.missing.includes(a.file) ? "- Missing " + a.file : "- [" + basename(a.file) + "](" + a.file + ")"), "");
      }
    }
  }
  lines.push("## Reproduction", "", "Use the matching Hecue 0.0.1 CLI with a trusted local bundle.",
    "Run `hecue verify BUNDLE` to check files and reconstruct each patch without opening a browser.",
    r.plan.project ? "Run `hecue reproduce BUNDLE NEW_DIRECTORY` to execute trusted project code and repeat each check."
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
  for (const build of data.builds) {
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
    protocolVersion: 1, mode: data.mode, framework: "0.0.1", rules: data.rules,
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
      index.framework !== "0.0.1") throw new Error("Unsupported bundle");
  const checked = new Set<string>();
  for (const entry of index.files) {
    if (checked.has(entry.file) || !isDeepStrictEqual(describe(dir, entry.file), entry)) throw new Error("Bundle file drift");
    checked.add(entry.file);
  }
  const data: Report = json("report.json");
  readReport(data);
  const history = fromRows(json("journal.json"));
  const expected = report(dir, history, true);
  if (!isDeepStrictEqual(data, expected) || readFileSync(join(dir, "REPORT.md"), "utf8") !== markdown(expected)) {
    throw new Error("Report differs from the recorded observations and decisions");
  }
  const plan = parsePlan(data.plan);
  if (data.mode !== index.mode || bundleInputs(plan).some(file => !checked.has(file)) ||
      !data.builds.length || data.rules !== index.rules || plan.taskId !== data.taskId ||
      plan.environmentId !== index.environmentId || manifest(join(dir, "input")) !== plan.inputDigest) {
    throw new Error("Incomplete bundle or input drift");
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
        const observations = await collect(data.plan, work, join(temp, "evidence-" + i), build.buildId,
          AbortSignal.timeout(120000));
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
            if (!isDeepStrictEqual(JSON.parse(readFileSync(original, "utf8")), JSON.parse(readFileSync(repeated, "utf8")))) {
              throw new Error("Fresh project reading differs for " + criterionId);
            }
          }
        }
        for (const { criterionId, outcome } of observations) fresh.push({ criterionId, outcome });
      }
      results.push({ buildId: build.buildId, restored: true, fresh });
    }
    if (restoreOnly && out) {
      const last = results.length - 1;
      renameSync(join(temp, "build-" + last), freshOutput(dir, out));
      return { mode: data.mode, taskId: data.taskId, results, buildId: results[last]!.buildId, destination: out };
    }
    return { mode: data.mode, taskId: data.taskId, results };
  } finally {
    if (!reproduce) rmSync(temp, { recursive: true, force: true });
  }
}
