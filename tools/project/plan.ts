import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { localInput } from "../host/local.ts";
import { selected } from "./files.ts";
import { discover } from "./discover.ts";
import { preflight } from "./preflight.ts";
import { buildVersion } from "./build.ts";
import { parsePlan, parseProject, projectCriteria, type Intent, type Plan, type ProjectSpec } from "@hecue/contracts";
import type { Receipt } from "@hecue/kernel";
import { manifest } from "../host/workspace.ts";
import { append } from "../runtime/journal.ts";

export const chromiumVersion = "149.0.7827.55";
export function environment(checks: ProjectSpec["checks"], build?: ProjectSpec["build"]) {
  return [checks.some(c => c.kind !== "web") && "node-" + process.versions.node,
    checks.some(c => c.kind === "web") && "chromium-" + chromiumVersion,
    checks.some(c => c.kind === "service") && "http-sqlite-" + process.versions.sqlite,
    build && "esbuild-" + buildVersion].filter(Boolean).join("-") || "unassigned";
}

export function projectPlan(taskId: string, inputDigest: string, spec: ProjectSpec, modelLimit?: Plan["modelLimit"],
                            intent?: Intent, memory?: Plan["memory"]) {
  const { files, share, checks, writable, request, projectId, build } = spec;
  const outcomes = projectCriteria(spec);
  return parsePlan({
    protocolVersion: 1, mode: "project", taskId, projectId, request, inputDigest, revision: 1,
    project: { files, share, checks, ...(build && { build }) }, writable, environmentId: environment(checks, build),
    ...(memory && { memory }),
    writerId: modelLimit?.hostVersion ? "local-writer" : modelLimit ? "codex-writer" : "handoff-writer", ...(modelLimit && { modelLimit }), ...(intent && { intent }),
    goals: outcomes.map(c => c.id),
    criteria: outcomes.map(({ id, reviewer, expectation }) => ({
      id, expectation, required: true, method: "artifact", reviewerIds: [reviewer],
    })),
    steps: outcomes.map(({ id }) => ({ id, goal: id, criterionId: id, skill: "artifact",
      after: build && id !== "compile" ? ["compile"] : [] })),
    budget: { totalMs: 1800000, reserveMs: 300000, maxBuilds: 3 },
  });
}

export function createProject(home: string, taskId: string, directory: string, input: unknown,
                              modelLimit?: Plan["modelLimit"], memory?: Plan["memory"]) {
  return register(home, taskId, directory, parseProject(input), modelLimit, undefined, memory);
}

export async function createIntent(home: string, taskId: string, directory: string, request: string,
                                   limit: NonNullable<Plan["modelLimit"]>, memory?: Plan["memory"]) {
  const { files, writable, ...map } = discover(directory, request);
  if (!map.entries.length || !writable.length) throw new Error("No supported project entry. Run scan to inspect the scope.");
  if (map.external.length) throw new Error("Unresolved external packages. Prepare a self-contained entry or use a narrower scope.");
  const spec = { projectId: memory?.scope.projectId ?? taskId, request, files, writable, share: files, checks: [] };
  return register(home, taskId, directory, spec, { ...limit, includesPlanning: true },
    { ...map, stage: "mapped", primaryCount: 0, assumptions: [], categories: [], risks: [] }, memory);
}

async function register(home: string, taskId: string, directory: string, spec: ProjectSpec,
                        modelLimit?: Plan["modelLimit"], intent?: Intent, memory?: Plan["memory"]) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(taskId)) throw new Error("Invalid task ID");
  projectPlan(taskId, "0".repeat(64), spec, modelLimit, intent, memory);
  const files = selected(directory, spec.files);
  if (intent) preflight(intent, files);
  if (files.some(file => spec.writable.includes(file.path) && !(file.mode & 0o200))) {
    throw new Error("Writable files must have owner write permission");
  }
  const root = join(home, taskId);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(root, { mode: 0o700 });
  try {
    const source = join(root, "input");
    for (const { path, content, mode } of files) {
      const dest = join(source, path);
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      writeFileSync(dest, content, { flag: "wx", mode: 0o600 });
      chmodSync(dest, mode);
    }
    const plan = projectPlan(taskId, manifest(source), spec, modelLimit, intent, memory);
    if (modelLimit) {
      const payload = projectPayload(plan, source);
      if (modelLimit.hostVersion) localInput(payload);
    }
    return await append(root, undefined, { type: "planned", plan });
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

export function applyHandoff(plan: Plan, work: string, proposal: string) {
  for (const { path, content } of selected(proposal, plan.writable)) writeFileSync(join(work, path), content);
  if (manifest(proposal) !== manifest(work)) throw new Error("Unexpected proposal files or mode");
}

// This projection is the entire data boundary with the writer. Keep private inputs,
// assertions, runtime output, local paths and the journal on the observer side.
export function projectPayload(plan: Plan, work: string, previous?: Receipt) {
  if (!plan.project || !plan.modelLimit) throw new Error("Missing managed project");
  const files = selected(work, plan.project.share).map(({ path, content }) =>
    ({ path, content, writable: plan.writable.includes(path) }));
  const request = JSON.stringify({
    goal: plan.request,
    ...(plan.intent && { build: plan.project.build ?? null }),
    outcomes: plan.criteria.map((rule, i) => ({

      // Never relay model-authored case text to a writer. It may contain an answer.
      expectation: plan.intent ? rule.id === "compile" ? "Compile successfully." :
        plan.intent.categories[i - Number(!!plan.project!.build)] + " behavior" : rule.expectation,
      result: previous?.review.evidence.find(e => e.criterionId === rule.id)?.outcome ?? "unknown",
    })),
  });
  if (Buffer.byteLength(JSON.stringify({ request, files })) > 480 * 1024) throw new Error("Project model input too large");
  return { files, request };
}
