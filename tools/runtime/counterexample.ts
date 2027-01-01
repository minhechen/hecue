import { projectPlan } from "../project/plan.ts";
import { effectCoverage } from "../project/effects.ts";
import { writeFileSync, constants, copyFileSync, mkdirSync, readFileSync, realpathSync, renameSync, mkdtempSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parsePlan, parseProject, type Plan } from "@hecue/contracts";
import type { Artifact, State } from "@hecue/kernel";
import { challengeProject } from "../project/challenge.ts";
import { append, load, type History } from "./journal.ts";
import { describe, sha } from "./evidence.ts";

type Comparison = Awaited<ReturnType<typeof challengeProject>>;
type Hold = NonNullable<State["counterexample"]>;

function inspect(plan: Plan, result: Comparison, criterionId: string) {
  const { build, checks } = plan.project!;
  const criteriaDigest = sha(JSON.stringify({ build, checks, categories: plan.intent?.categories }));
  if (result.status !== "escaped" || result.taskId !== plan.taskId || result.revision !== plan.revision ||
      result.environmentId !== plan.environmentId || result.criteriaDigest !== criteriaDigest ||
      result.detectedBy.length || !checks.some(c => c.id === criterionId)) throw new Error("No matching escaped comparison");
  const artifacts: Artifact[] = [];
  for (const side of ["reference", "rejected"] as const) {
    const row = result[side];
    if (row.status !== "passed" || row.results.length !== checks.length + Number(!!build) ||
        !checks.every(c => row.results.some(r => r.criterionId === c.id))) throw new Error("Incomplete comparison");
    for (const item of row.results) {
      if (item.outcome !== "met" || !item.conclusive || !item.evidence.length ||
          item.evidence.some(a => !a.file.startsWith(side + "/"))) throw new Error("Invalid comparison proof");
      artifacts.push(...item.evidence);
    }
  }
  return artifacts;
}

// Only a new, approved comparison may place a hold. Never import an arbitrary
// JSON verdict or let an exploratory pair change an unrelated task.
export async function confirmComparison(root: string, history: History, output: string, result: Comparison,
                                         criterionId: string, actor: string, reason: string) {
  const { state } = history;
  const { plan, grant } = state;
  if (!grant || grant.expires <= Date.now() || result.rejected.buildId !== state.receipts.at(-1)?.manifest ||
      !actor.trim() || actor === plan.writerId || !reason.trim()) throw new Error("Confirm only a reviewed defect on the current build");
  const expected = inspect(plan, result, criterionId);
  const temp = mkdtempSync(join(root, ".comparison-"));
  const prefix = "comparison/" + basename(temp) + "/";
  try {
    const record = describe(output, "challenge.json");
    if (!isDeepStrictEqual(result, JSON.parse(readFileSync(join(output, record.file), "utf8")))) throw new Error("Comparison drift");
    const artifacts = [record, ...expected].map(a => {
      if (!isDeepStrictEqual(describe(output, a.file), a)) throw new Error("Comparison evidence drift");
      const file = join(temp, a.file);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      copyFileSync(join(output, a.file), file, constants.COPYFILE_EXCL);
      if (!isDeepStrictEqual(describe(temp, a.file), a)) throw new Error("Comparison evidence changed");
      return { ...a, file: prefix + a.file };
    });
    const hold: Hold = { taskId: plan.taskId, revision: plan.revision, environmentId: plan.environmentId,
      grant: grant.id, at: Date.now(), criterionId, actor, reason, criteriaDigest: result.criteriaDigest,
      reference: result.reference.buildId, rejected: result.rejected.buildId, artifacts };
    mkdirSync(join(root, "comparison"), { recursive: true, mode: 0o700 });
    if (realpathSync(join(root, "comparison")) !== join(realpathSync(root), "comparison")) {
      throw new Error("Keep comparison evidence in the task directory");
    }
    renameSync(temp, join(root, prefix));
    return await append(root, history, { type: "challenged", result: hold });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function checkComparison(root: string, plan: Plan, hold: Hold) {
  const missing = hold.artifacts.filter(a => {
    try { return !isDeepStrictEqual(describe(root, a.file), a); } catch { return true; }
  }).map(a => a.file);
  if (!missing.length) {
    const file = hold.artifacts[0]!.file;
    const prefix = dirname(file) + "/";
    const data: Comparison = JSON.parse(readFileSync(join(root, file), "utf8"));
    const inputs = inspect(plan, data, hold.criterionId);
    if (hold.criteriaDigest !== data.criteriaDigest || hold.reference !== data.reference.buildId ||
        hold.rejected !== data.rejected.buildId || !isDeepStrictEqual(hold.artifacts, [describe(root, file),
          ...inputs.map(a => ({ ...a, file: prefix + a.file }))])) throw new Error("Unbound comparison");
  }
  return { ...hold, missing };
}

// Test an additive revision against the same two inputs. Neither the old
// verdict nor any model grant transfers to the proposed acceptance suite.
export async function strengthen(root: string, history: History, reference: string, additions: unknown,
                                 output: string, actor: string, reason: string) {
  const { plan, counterexample, grant, active, suspended, receipts } = history.state;
  const rejected = receipts.at(-1);
  if (!plan.project || !counterexample || !grant || grant.expires <= Date.now() || active || suspended ||
      !rejected || checkComparison(root, plan, counterexample).missing.length ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(actor) || actor === plan.writerId ||
      !reason.trim() || reason.length > 512 || /[\p{Cc}\p{Cf}]/u.test(reason) ||
      !Array.isArray(additions) || !additions.length) throw new Error("Require a confirmed defect and attributed additional checks");
  const spec = parseProject({ ...plan.project, projectId: plan.projectId, request: plan.request, writable: plan.writable,
    share: [], checks: [...plan.project.checks, ...additions] });
  const proposal = parsePlan({ ...projectPlan(plan.taskId, plan.inputDigest, spec, undefined, undefined, undefined,
    plan.reviewPolicy), revision: plan.revision + 1, budget: plan.budget });
  if (!isDeepStrictEqual(proposal.project!.checks.slice(0, plan.project.checks.length), plan.project.checks) ||
      proposal.environmentId !== plan.environmentId || effectCoverage(proposal).some(r => !r.cases.length)) {
    throw new Error("Preserve the original checks and environment and cover every required effect");
  }
  const comparison = await challengeProject(proposal, reference, join(root, rejected.review.task.attemptId, "build"),
    output, join(root, "input"), counterexample);
  const detected = comparison.status === "detected" && comparison.detectedBy.some(c =>
    additions.some(check => check.id === c.criterionId));
  if ((await load(root)).digest !== history.digest || Date.now() >= grant.expires) {
    throw new Error("Task or grant changed during recheck");
  }
  const review = { taskId: plan.taskId, revision: proposal.revision, actor, reason,
    previous: history.digest, previousCriteria: counterexample.criteriaDigest, criteria: comparison.criteriaDigest,
    reference: counterexample.reference, rejected: counterexample.rejected, detected,
    detectedBy: comparison.detectedBy, modelCalls: 0, deliveryHeld: true, releaseApproved: false };
  const write = (file: string, data: unknown) => writeFileSync(join(output, file), JSON.stringify(data, null, 2) + "\n",
    { flag: "wx", mode: 0o600 });
  if (detected) write("proposed-checks.json", spec);
  write("reassessment.json", review);
  return review;
}
