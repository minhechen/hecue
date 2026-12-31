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
import { judgeWeb, observeWeb } from "./browser.ts";
import { judgeModule, judgeNode, observeModule, observeNode } from "./node.ts";
import { judgeService, observeService } from "./service.ts";
import { buildProject, judgeBuild } from "./build.ts";
import { chromiumVersion, environment } from "./plan.ts";

type Check = ProjectSpec["checks"][number] | { kind: "build"; id: "compile"; spec: ProjectBuild };

function sequence(scope: NonNullable<Plan["project"]>): readonly Check[] {
  return scope.build ? [{ kind: "build", id: "compile", spec: scope.build }, ...scope.checks] : scope.checks;
}

function judge(check: Check, reading: unknown) {
  const met = check.kind === "node" ? judgeNode(check, reading)
    : check.kind === "module" ? judgeModule(check, reading)
    : check.kind === "service" ? judgeService(check, reading)
    : check.kind === "build" ? judgeBuild(check.spec, reading) : judgeWeb(check, reading);
  const outcome = met ? "met" : "violated";
  const measurement = check.kind === "node" ? "Process exit and both output streams"
    : check.kind === "module" ? "Exported function result"
    : check.kind === "service" ? (check.database ? "HTTP responses and persisted rows" : "HTTP responses")
    : check.kind === "build" ? "Compilation and output" : "Visible result and browser activity";
  const reviewerId = check.kind === "build" ? "builder" : check.kind + "-observer";
  return { reviewerId, outcome, detail: measurement + (met ? " matched." : " did not match.") + " See " + check.id + ".json." };
}

export async function observeProject(plan: Plan, work: string, output: string, buildId: string, signal: AbortSignal) {
  const scope = plan.project;
  if (!scope || plan.environmentId !== environment(scope.checks, scope.build)) throw new Error("Project environment drift");
  signal.throwIfAborted();
  mkdirSync(output, { recursive: true, mode: 0o700 });
  if (scope.checks.some(c => c.kind !== "web")) {
    const probe = mkdtempSync(join(tmpdir(), "hecue-node-check-"));
    try { checkIsolation(probe); } finally { rmSync(probe, { recursive: true, force: true }); }
  }
  const browser = scope.checks.some(c => c.kind === "web") ? await launchObserver() : undefined;
  const results = [];
  let temp: string | undefined;
  try {
    if (browser && browser.version() !== chromiumVersion) throw new Error("Browser version drift");
    let tree = work;
    let digest = buildId;
    const files = [...scope.files];
    for (const check of sequence(scope)) {
      signal.throwIfAborted();
      const criterionId = check.id;
      const name = criterionId + ".json";
      const screenshot = criterionId + ".png";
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
      } else if (check.kind === "service") reading = await observeService(check, tree, signal, digest);
      else if (check.kind === "node") reading = await observeNode(check, tree, signal, digest);
      else if (check.kind === "module") reading = await observeModule(check, tree, signal, digest);
      else reading = await observeWeb(browser!, check, tree, files, join(output, screenshot), signal,
        scope.build?.platform === "browser" ? scope.build.output : undefined);
      const record = { buildId, criterionId, checkDigest: sha(JSON.stringify(check)), reading };
      writeFileSync(join(output, name), JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      const result = judge(check, reading);
      results.push({ criterionId, ...result, files: check.kind === "web" ? [name, screenshot] : [name] });
      if (check.kind === "build" && result.outcome === "violated") break;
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
  for (const check of sequence(plan.project)) {
    const sourceId = attemptId + "." + check.id;
    const prefix = attemptId + "/evidence/" + check.id;
    const file = prefix + ".json";
    expected.push(describe(root, file, sourceId));
    if (check.kind === "web") expected.push(describe(root, prefix + ".png", sourceId));
    const record = JSON.parse(readFileSync(join(root, file), "utf8"));
    const observation = review.evidence.find(e => e.criterionId === check.id);
    const { outcome, detail, reviewerId } = judge(check, record?.reading);
    if (record.buildId !== buildId || record.criterionId !== check.id || record.checkDigest !== sha(JSON.stringify(check)) ||
        observation?.id !== sourceId || observation.sourceId !== sourceId || observation.method !== "artifact" ||
        observation.reviewerId !== reviewerId || observation.detail !== detail || observation.outcome !== outcome) {
      throw new Error("Recorded result disagrees with project evidence for " + check.id);
    }
    observed++;
    if (check.kind === "build" && outcome === "violated") break;
  }
  if (observed !== review.evidence.length || !isDeepStrictEqual(artifacts, expected)) throw new Error("Project evidence file mismatch");
}
