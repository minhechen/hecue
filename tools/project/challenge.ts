import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parsePlan, projectCriteria, type Plan } from "@hecue/contracts";
import { manifest } from "../host/workspace.ts";
import { describe, sha } from "../runtime/evidence.ts";
import { selected } from "./files.ts";
import { observeProject } from "./observe.ts";
import { isConclusive } from "./quality.ts";

function functionalPlan(input: Plan) {
  const { reviewPolicy: _reviewPolicy, outcomeReview: _outcomeReview, ...plan } = parsePlan(input);
  if (!plan.project || !plan.project.checks.length || (plan.intent && plan.intent.stage !== "locked")) {
    throw new Error("Challenge requires a project with frozen checks");
  }
  // Only the original assertions can detect a difference between the two
  // sources. Running derived reviews here would test the reviewers as well.
  // The comparison is local. Keep the locked category labels separately from the executable plan.
  const { requires: _effects, ...scope } = plan.project;
  const ids = new Set(projectCriteria(scope).map(item => item.id));
  const steps = plan.steps.filter(step => ids.has(step.criterionId));
  return {
    ...plan, project: scope, criteria: plan.criteria.filter(rule => ids.has(rule.id)), steps,
    goals: plan.goals.filter(goal => steps.some(step => step.goal === goal)),
  };
}

function prepare(root: string, files: readonly string[], work: string) {
  const original = selected(root, files);
  for (const { path, content, mode } of original) {
    const dest = join(work, path);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    writeFileSync(dest, content, { flag: "wx", mode: 0o600 });
    chmodSync(dest, mode);
  }
  const buildId = manifest(work);
  return {
    work, buildId,
    verify() {
      if (manifest(work) !== buildId || !isDeepStrictEqual(selected(root, files), original)) {
        throw new Error("Challenge source changed during observation");
      }
    },
  };
}

async function measure(plan: Plan, source: ReturnType<typeof prepare>, output: string, side: string, signal: AbortSignal, original?: string) {
  const { work, buildId } = source;
  const scope = plan.project!;
  const directory = join(output, side);
  let observations;
  try {
    observations = await observeProject(plan, work, directory, buildId, signal, true, undefined, original);
  } catch {
    return { buildId, status: "inconclusive", results: [], reason: signal.aborted ? "timeout" : "observation-failed" };
  }
  const results = observations.map(({ criterionId, files, outcome }) => {
    const index = scope.checks.findIndex(check => check.id === criterionId);
    const check = scope.checks[index];
    const category = check ? plan.intent?.categories[index] ?? "authored" : "build";
    const evidence = files.map(name => describe(output, side + "/" + name));
    const record = JSON.parse(readFileSync(join(directory, criterionId + ".json"), "utf8"));
    if (record.buildId !== buildId || record.criterionId !== criterionId ||
        record.checkDigest !== sha(JSON.stringify(check ?? { kind: "build", id: "compile", spec: scope.build }))) {
      throw new Error("Challenge evidence drift");
    }
    const conclusive = outcome === "met" || Boolean(check && isConclusive(check, record.reading));
    const advice = conclusive ? undefined : check?.kind === "web"
      ? "Read a stable visible result. A selector that encodes the expected count or value can disappear on the faulty version."
      : "Obtain a completed observation on both versions. A build failure or crash cannot prove a difference in behavior.";
    return { criterionId, category, outcome, conclusive, evidence, ...(advice && { advice }) };
  });
  const failed = results.some(item => item.conclusive && item.outcome === "violated");
  const passed = results.length === plan.criteria.length && results.every(item => item.outcome === "met");
  return { buildId, results, status: failed ? "failed" : passed ? "passed" : "inconclusive" };
}

// Reference and rejected are caller-supplied labels. Neither the task ledger
// nor its original verdict is changed by this independent comparison.
export async function challengeProject(input: Plan, good: string, bad: string, output: string, original?: string,
                                       pair?: { reference: string; rejected: string }) {
  const plan = functionalPlan(input);
  const { files, checks, build } = plan.project!;
  const roots = [good, bad].map(root => realpathSync(root));
  if (roots[0] === roots[1]) throw new Error("Challenge needs distinct source directories");
  const out = join(realpathSync(dirname(resolve(output))), basename(resolve(output)));
  if (lstatSync(out, { throwIfNoEntry: false }) || roots.some(root => relative(root, out).split(sep)[0] !== "..")) {
    throw new Error("Use a fresh challenge directory outside both sources");
  }
  const temp = mkdtempSync(join(tmpdir(), "hecue-challenge-"));
  try {
    const positive = prepare(good, files, join(temp, "reference"));
    const negative = prepare(bad, files, join(temp, "rejected"));
    if (pair && (positive.buildId !== pair.reference || negative.buildId !== pair.rejected)) {
      throw new Error("Use the same reference and rejected build as the confirmed comparison");
    }
    if (positive.buildId === negative.buildId) throw new Error("Challenge sources have identical selected files");
    mkdirSync(out, { mode: 0o700 });
    const signal = AbortSignal.timeout(Math.min(1_800_000, plan.budget.totalMs - plan.budget.reserveMs));
    const reference = await measure(plan, positive, out, "reference", signal, original);
    const rejected = reference.status === "passed" ? await measure(plan, negative, out, "rejected", signal, original)
      : { buildId: negative.buildId, status: "skipped", results: [] };
    positive.verify();
    negative.verify();
    const detectedBy = rejected.results.filter(r => r.outcome === "violated" && r.conclusive)
      .map(({ criterionId, category }) => ({ criterionId, category }));
    const status = reference.status === "failed" ? "baseline-failed" : detectedBy.length ? "detected"
      : rejected.status === "passed" ? "escaped" : "inconclusive";
    const criteriaDigest = sha(JSON.stringify({ build, checks, categories: plan.intent?.categories }));
    const result = { taskId: plan.taskId, revision: plan.revision, environmentId: plan.environmentId, status,
      criteriaDigest, reference, rejected, detectedBy,
      ...(status === "escaped" && { advice: "Add a case that exercises the changed behavior, then compare both versions again." }),
      ...(status === "baseline-failed" && { advice: "Check the reference and expected values before evaluating the rejected version." }) };
    writeFileSync(join(out, "challenge.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    return result;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
