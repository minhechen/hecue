import { directEvidence } from "./effects.ts";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Plan, ProjectSpec, ProjectBuild } from "@hecue/contracts";
import type { Receipt } from "@hecue/kernel";
import { checkIsolation } from "../host/isolation.ts";
import { manifest } from "../host/workspace.ts";
import { describe, sha } from "../runtime/evidence.ts";
import { launchObserver } from "../web/context.ts";
import { matches, measureQuality, reviewCheck, reviewGates, qualitySummary, type CheckReview, type ReplayTarget, type Visit } from "./quality.ts";
import { verifyJudgment, validateJourney } from "./judgment.ts";
import { observeWeb, unavailableDownload, type Journey, type WebReading } from "./browser.ts";
import { measureReference, resolveReference } from "./reference.ts";
import { observeModule, observeNode } from "./node.ts";
import { observeService, serviceOutcome } from "./service.ts";
import { buildProject, judgeBuild } from "./build.ts";
import { chromiumVersion, environment } from "./plan.ts";

type Check = ProjectSpec["checks"][number] | { kind: "build"; id: "compile"; spec: ProjectBuild };

function sequence(scope: NonNullable<Plan["project"]>): readonly Check[] {
  return scope.build ? [{ kind: "build", id: "compile", spec: scope.build }, ...scope.checks] : scope.checks;
}

function judge(check: Check, reading: unknown) {
  const outcome = check.kind === "service" ? serviceOutcome(check, reading) :
    (check.kind === "build" ? judgeBuild(check.spec, reading) : matches(check, reading)) ? "met" :
      check.kind === "web" && unavailableDownload(check, reading as WebReading) ? "unavailable" : "violated";
  const measurement = check.kind === "node" ? "Process exit and both output streams"
    : check.kind === "module" ? "Exported function result"
    : check.kind === "service" ? (check.ui ? "Form, responses, fresh session and stored rows" :
      check.database ? "HTTP responses and persisted rows" : "HTTP responses")
    : check.kind === "build" ? "Compilation and output"
    : check.download ? "Visible result, saved file and browser activity" : "Visible result and browser activity";
  const reviewerId = check.kind === "build" ? "builder" : check.kind + "-observer";
  const finding = outcome === "met" ? " matched." : outcome === "unavailable" ? " need more evidence." : " did not match.";
  return { reviewerId, outcome, detail: measurement + finding + " See " + check.id + ".json." };
}

export type ReplaySampling = ReadonlyMap<string, { targets: ReplayTarget[]; journey: boolean }>;

export async function observeProject(plan: Plan, work: string, output: string, buildId: string, signal: AbortSignal, comparison = false,
                                     replay?: ReplaySampling, original?: string) {
  const scope = plan.project;
  if (!scope || plan.environmentId !== environment(scope.checks, scope.build)) throw new Error("Project environment drift");
  signal.throwIfAborted();
  // A challenge copy is not an oracle. Even its read-only assets must match
  // the same frozen original used to judge the candidate.
  const sources = new Set(scope.checks.flatMap(c => c.kind === "web" && c.download && "source" in c.download
    ? [c.download.source] : []));
  if (sources.size && (!original || manifest(original) !== plan.inputDigest ||
      [...sources].some(path => describe(original, path).sha256 !== describe(work, path).sha256))) {
    throw new Error("Download source drift");
  }
  mkdirSync(output, { recursive: true, mode: 0o700 });
  if (scope.checks.some(c => c.kind !== "web")) {
    const probe = mkdtempSync(join(tmpdir(), "hecue-node-check-"));
    try { checkIsolation(probe); } finally { rmSync(probe, { recursive: true, force: true }); }
  }
  const browser = scope.checks.some(c => c.kind === "web" || (c.kind === "service" && c.ui)) ? await launchObserver() : undefined;
  const results = [];
  let temp: string | undefined;
  try {
    if (browser && browser.version() !== chromiumVersion) throw new Error("Browser version drift");
    let tree = work;
    let digest = buildId;
    const files = [...scope.files];
    const reviews: CheckReview[] = [];
    const read = (check: ProjectSpec["checks"][number], screenshot?: string, visit?: Visit, journey?: Journey) => {
      signal.throwIfAborted();
      switch (check.kind) {
        case "service": return observeService(check, tree, signal, digest, browser && { browser, files });
        case "node": return observeNode(check, tree, signal, digest);
        case "module": return observeModule(check, tree, signal, digest);
        case "web": return observeWeb(browser!, check, tree, files, screenshot, signal,
          scope.build?.platform === "browser" ? scope.build.output : undefined, visit,
          comparison ? "comparison" : plan.reviewPolicy ? "review" : "legacy", journey, !!plan.intent?.browserControls);
      }
    };
    for (const rule of sequence(scope)) {
      signal.throwIfAborted();
      const reference = rule.kind === "module" ? await measureReference(rule, original, plan.inputDigest, signal) : undefined;
      const check = rule.kind === "module" ? resolveReference(rule, reference, plan.inputDigest) : rule;
      const criterionId = check.id;
      const name = criterionId + ".json";
      const screenshot = criterionId + ".png";
      const sampling = replay?.get(criterionId);
      const journey: Journey | undefined = check.kind === "web" && plan.outcomeReview && !comparison && sampling?.journey !== false
        ? { messages: [], tabs: [], ...(plan.intent?.browserControls === "pressed-v1" && { pressed: [] }) } : undefined;
      let reading: unknown;
      if (check.kind === "build") {
        temp = mkdtempSync(join(tmpdir(), "hecue-build-"));
        const dest = join(temp, "runtime");
        const result = await buildProject(check.spec, work, files, dest, signal);
        if (result.ok) {
          tree = dest;
          files.push(check.spec.output);
          digest = manifest(tree);
          if (describe(tree, check.spec.output).sha256 !== result.sha256) throw new Error("Compiler output drift");
        }
        reading = result;
      } else reading = await read(check, join(output, screenshot), undefined, journey);
      const result = judge(check, reading);
      const artifacts = check.kind === "web" ? [name, screenshot] : [name];
      if (check.kind === "web" && (reading as WebReading).download?.file?.bytes) artifacts.push(criterionId + ".download");
      const proof = criterionId + ".review.png";
      const passed = result.outcome === "met";
      const quality = plan.reviewPolicy && passed && check.kind !== "build"
        ? await measureQuality(check, read, join(output, proof), signal, sampling?.targets) : undefined;
      if (plan.reviewPolicy && check.kind !== "build") reviews.push(reviewCheck(check, passed, quality));
      if (quality?.findings.length) artifacts.push(proof);
      const record = { buildId, criterionId, checkDigest: sha(JSON.stringify(rule)), reading, quality, journey, reference };
      writeFileSync(join(output, name), JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      results.push({ criterionId, ...result, files: artifacts });
      if (check.kind === "build" && result.outcome === "violated") break;
    }
    for (const { reading, ...result } of [...reviewGates(plan, reviews), ...directEvidence(plan, results)]) {
      const name = result.criterionId + ".json";
      writeFileSync(join(output, name), JSON.stringify({ buildId, ...result, reading }, null, 2) + "\n",
        { flag: "wx", mode: 0o600 });
      results.push({ ...result, files: [name] });
    }
    signal.throwIfAborted();
    if (manifest(tree) !== digest) throw new Error("Measured tree changed");
    return results;
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
    await browser?.close();
  }
}

// Recompute every result from pinned inputs and captured readings, without running project code.
export function verifyProject(root: string, receipt: Receipt, plan: Plan) {
  const { review, artifacts, patch } = receipt;
  const { attemptId, buildId } = review.task;
  if (!plan.project || review.mode !== "project" || !plan.project.checks.length ||
      receipt.manifest !== buildId || (patch && patch !== attemptId + "/change.patch")) {
    throw new Error("Incomplete project evidence");
  }
  const expected = patch ? [describe(root, patch)] : [];
  let observed = 0;
  const reviews: CheckReview[] = [];
  for (const check of sequence(plan.project)) {
    const sourceId = attemptId + "." + check.id;
    const prefix = attemptId + "/evidence/" + check.id;
    const file = prefix + ".json";
    expected.push(describe(root, file, sourceId));
    if (check.kind === "web") expected.push(describe(root, prefix + ".png", sourceId));
    const record = JSON.parse(readFileSync(join(root, file), "utf8"));
    const observation = review.evidence.find(e => e.criterionId === check.id);
    if (check.kind !== "module" && record?.reference !== undefined) throw new Error("Unexpected module reference");
    const resolved = check.kind === "module" ? resolveReference(check, record?.reference, plan.inputDigest) : check;
    const { outcome, detail, reviewerId } = judge(resolved, record?.reading);
    if (check.kind === "web" && check.download) {
      const saved = (record.reading as WebReading).download!;
      if (saved.file?.bytes) {
        const artifact = describe(root, prefix + ".download", sourceId);
        if (artifact.bytes !== saved.file.bytes || artifact.sha256 !== saved.file.sha256) {
          throw new Error("Downloaded bytes differ from the recorded file");
        }
        expected.push(artifact);
      }
      if ("source" in check.download) {
        const { bytes, sha256 } = describe(join(root, "input"), check.download.source);
        const readings = [record.reading, record.quality?.repeat, ...(record.quality?.trials ?? []).map((t: {reading: unknown}) => t.reading)];
        if (readings.some(r => r?.download && !isDeepStrictEqual(r.download.source, { bytes, sha256 }))) {
          throw new Error("Download source drift");
        }
      }
    }
    if (record.buildId !== buildId || record.criterionId !== check.id || record.checkDigest !== sha(JSON.stringify(check)) ||
        observation?.id !== sourceId || observation.sourceId !== sourceId || observation.method !== "artifact" ||
        observation.reviewerId !== reviewerId || observation.detail !== detail || observation.outcome !== outcome) {
      throw new Error("Recorded result disagrees with project evidence for " + check.id);
    }
    if (plan.intent?.browserControls && check.kind === "web" && !record.journey) {
      throw new Error("Missing browser control evidence");
    }
    if (record.journey !== undefined) {
      if (!plan.outcomeReview || check.kind !== "web") throw new Error("Unexpected browser journey");
      validateJourney(check, record.journey, record.reading.completed, plan.intent?.browserControls === "pressed-v1");
    }
    if (plan.reviewPolicy && resolved.kind !== "build") {
      const summary = reviewCheck(resolved, outcome === "met", record.quality);
      if (summary.findings.length) expected.push(describe(root, prefix + ".review.png", sourceId));
      reviews.push(summary);
    }
    observed++;
    if (check.kind === "build" && outcome === "violated") break;
  }
  for (const result of [...reviewGates(plan, reviews), ...directEvidence(plan, review.evidence)]) {
    const { criterionId, reviewerId, detail, outcome } = result;
    const id = attemptId + "." + criterionId;
    const file = attemptId + "/evidence/" + criterionId + ".json";
    expected.push(describe(root, file, id));
    const record = JSON.parse(readFileSync(join(root, file), "utf8"));
    const observation = review.evidence.find(e => e.criterionId === criterionId);
    if (!isDeepStrictEqual(record, { buildId, ...result }) || observation?.id !== id || observation.sourceId !== id ||
        observation.method !== "artifact" || observation.detail !== detail ||
        observation.reviewerId !== reviewerId || observation.outcome !== outcome) {
      throw new Error("Review does not match project evidence for " + criterionId);
    }
    observed++;
  }
  if (receipt.preliminary) {
    const { preliminary, ...base } = receipt;
    const prior = verifyJudgment(root, plan, { ...base, review: preliminary.review, artifacts: [...expected, preliminary.artifact] });
    if (!plan.recheck || !prior.judgment.uncertain || prior.judgment.findings.some(f => f.finding === "violated") ||
        !isDeepStrictEqual(prior.artifact, preliminary.artifact)) throw new Error("Invalid preliminary assessment");
    expected.push(prior.artifact);
  }
  const outcome = plan.outcomeReview && review.evidence.some(e => e.criterionId === "outcome-review")
    ? verifyJudgment(root, plan, receipt) : undefined;
  if (outcome) {
    expected.push(outcome.artifact);
    observed++;
  }
  if (observed !== review.evidence.length || !isDeepStrictEqual(artifacts, expected)) throw new Error("Project evidence file mismatch");
  if (plan.reviewPolicy) return { ...qualitySummary(plan, reviews), ...(outcome && { judgment: outcome.judgment }) };
}
