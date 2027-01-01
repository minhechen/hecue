import { completeScope } from "./effects.ts";
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { localInput } from "../host/local.ts";
import { experienceAdvice, experienceCodes, type ExperienceCode } from "./experience.ts";
import type { repairBrief } from "./repair.ts";
import { guidance, type Judgment } from "./judgment.ts";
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
    checks.some(c => c.kind === "web" || (c.kind === "service" && c.ui)) && "chromium-" + chromiumVersion,
    checks.some(c => c.kind === "service") && "http-sqlite-" + process.versions.sqlite,
    build && "esbuild-" + buildVersion].filter(Boolean).join("-") || "unassigned";
}

export function projectPlan(taskId: string, inputDigest: string, spec: ProjectSpec, modelLimit?: Plan["modelLimit"],
                            intent?: Intent, memory?: Plan["memory"], reviewPolicy?: Plan["reviewPolicy"],
                            outcomeReview?: Plan["outcomeReview"]) {
  const { files, share, writable, request, projectId, build } = spec;
  const { checks, requires, intent: completed } = completeScope(spec, intent);
  const project = { files, share, checks, ...(build && { build }), ...(requires.length && { requires }) };
  const outcomes = projectCriteria(project, reviewPolicy, !!outcomeReview);
  const method = (id: string) => outcomeReview && id === "outcome-review" ? "design-review" : "artifact";
  return parsePlan({
    protocolVersion: 1, mode: "project", taskId, projectId, request, inputDigest, revision: 1,
    project, writable, environmentId: environment(checks, build),
    ...(outcomeReview?.guidance === "targeted-v3" && intent?.stage === "mapped" && { recheck: "once" }),
    ...(memory && { memory }), ...(reviewPolicy && { reviewPolicy }), ...(outcomeReview && { outcomeReview }),
    writerId: modelLimit?.hostVersion ? "local-writer" : modelLimit ? "codex-writer" : "handoff-writer", ...(modelLimit && { modelLimit }), ...(completed && { intent: completed }),
    goals: outcomes.map(c => c.id),
    criteria: outcomes.map(({ id, reviewer, expectation }) => ({
      id, expectation, required: true, method: method(id), reviewerIds: [reviewer],
    })),
    steps: outcomes.map(({ id }) => ({ id, goal: id, criterionId: id, skill: method(id),
      after: method(id) === "design-review" ? outcomes.slice(0, -1).map(c => c.id) : build && id !== "compile" ? ["compile"] : [] })),
    budget: { totalMs: 1800000, reserveMs: 300000, maxBuilds: 3 },
  });
}

export function createProject(home: string, taskId: string, directory: string, input: unknown,
                              modelLimit?: Plan["modelLimit"], memory?: Plan["memory"],
                              reviewPolicy: NonNullable<Plan["reviewPolicy"]> = "observe-v1") {
  return register(home, taskId, directory, parseProject(input), modelLimit, undefined, memory, reviewPolicy);
}

export async function createIntent(home: string, taskId: string, directory: string, request: string,
                                   limit: NonNullable<Plan["modelLimit"]>, memory?: Plan["memory"],
                                   reviewPolicy: NonNullable<Plan["reviewPolicy"]> = "observe-v1",
                                   outcomeReview?: Plan["outcomeReview"]) {
  // Discovery has a local context view. Persist only the executable slice.
  const { files, writable, workspace, ...map } = discover(directory, request);
  if (!map.entries.length || !writable.length) throw new Error("No supported project entry. Run scan to inspect the scope.");
  if (workspace.blockers.length) throw new Error(workspace.blockers.join(" "));
  if (map.external.length) throw new Error("Unresolved external packages. Prepare a self-contained entry or use a narrower scope.");
  const share = files.filter(path => posix.basename(path) !== "package.json");
  const spec = { projectId: memory?.scope.projectId ?? taskId, request, files, writable, share, checks: [] };
  const browserControls = outcomeReview?.guidance === "targeted-v3" && map.entries.some(e => e.kind === "web")
    ? /\b(?:assistive technolog\w*|screen readers?|aria-pressed|accessible (?:selection|state))\b/i.test(request)
      ? "pressed-v1" as const : "native-v1" as const
    : undefined;
  return register(home, taskId, directory, spec, { ...limit, includesPlanning: true, ...(outcomeReview && { judging: true }) },
    { ...map, ...(browserControls && { browserControls }), stage: "mapped", primaryCount: 0, assumptions: [], categories: [], risks: [] }, memory, reviewPolicy, outcomeReview);
}

async function register(home: string, taskId: string, directory: string, spec: ProjectSpec,
                        modelLimit?: Plan["modelLimit"], intent?: Intent, memory?: Plan["memory"], reviewPolicy?: Plan["reviewPolicy"],
                        outcomeReview?: Plan["outcomeReview"]) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(taskId)) throw new Error("Invalid task ID");
  projectPlan(taskId, "0".repeat(64), spec, modelLimit, intent, memory, reviewPolicy, outcomeReview);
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
    const plan = projectPlan(taskId, manifest(source), spec, modelLimit, intent, memory, reviewPolicy, outcomeReview);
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

// Catch common copy mistakes before starting a repair. Inspect only the
// selected inputs and their parent directories. The host still checks the
// actual files and final manifest when applying the proposal.
export function preflightHandoff(plan: Plan, input: string, proposal: string) {
  const files = plan.project!.files;
  const original = selected(input, files);
  // Keep the same size limit on the writable batch as applyHandoff.
  const fixed = files.filter(path => !plan.writable.includes(path));
  const candidate = new Map([...selected(proposal, plan.writable), ...selected(proposal, fixed)]
    .map(file => [file.path, file]));
  const directories = new Set(["."]);
  let changed = false;
  for (const before of original) {
    const path = before.path;
    const after = candidate.get(path)!;
    for (let dir = posix.dirname(path); !directories.has(dir); dir = posix.dirname(dir)) directories.add(dir);
    if (before.mode !== after.mode) {
      const octal = (mode: number) => mode.toString(8).padStart(4, "0");
      throw new Error(`Proposal mode mismatch for ${path}. Expected ${octal(before.mode)}, found ${octal(after.mode)}. ` +
        "Preserve file permissions when copying.");
    }
    if (before.content === after.content) continue;
    if (!plan.writable.includes(path)) throw new Error("Restore the read-only proposal file " + path);
    changed = true;
  }
  for (const dir of directories) {
    for (const name of readdirSync(join(proposal, dir))) {
      const path = posix.join(dir, name);
      if (path !== ".git" && !directories.has(path) && !candidate.has(path)) {
        throw new Error("Unexpected proposal entry " + JSON.stringify(path) + ". Copy only the selected files.");
      }
    }
  }
  if (!changed) throw new Error("Writer returned no change");
}

export function applyHandoff(plan: Plan, work: string, proposal: string) {
  for (const { path, content } of selected(proposal, plan.writable)) writeFileSync(join(work, path), content);
  if (manifest(proposal) !== manifest(work)) throw new Error("Unexpected proposal files or mode");
}

// Report the interaction family when a regression follows a change. Keep
// selectors, keys, values and expected outcomes private.
function interactionGuidance(plan: Plan, previous?: Receipt) {
  if (!plan.outcomeReview || !previous?.patch) return [];
  const failed = new Set(previous.review.evidence.filter(e => e.outcome === "violated").map(e => e.criterionId));
  const checks = plan.project!.checks.filter(c => failed.has(c.id));
  const hints = new Set<string>();
  for (const check of checks) {
    if (check.kind !== "web") continue;
    if (check.actions.some(a => a.action === "press" || a.action === "pressButton")) {
      hints.add("Recheck keyboard behavior after the edit. Preserve ordinary keyboard activation and form submission " +
        "without requiring a new modifier or shortcut. Where the original form submitted with plain Enter, " +
        "keep that behavior in replacement editors too. Allow Shift+Enter for line breaks, respect composition " +
        "and keep displayed keyboard instructions accurate. Check global handlers and focus changes.");
    }
    if (check.download) {
      hints.add("Recheck the saved file, including its name, exact bytes and count. Only acknowledge a completed save.");
    }
    if (check.actions.some(a => a.action === "reload" || a.action === "reopen")) {
      hints.add("Recheck state after a reload. Preserve pending edits until success and avoid restoring stale data.");
    }
  }
  return [...hints];
}

// This projection is the entire data boundary with the writer. Keep private inputs,
// assertions, runtime output, local paths and the journal on the observer side.
export function projectPayload(plan: Plan, work: string, previous?: Receipt, issues: readonly ExperienceCode[] = [], judgment?: Judgment,
                               repair?: ReturnType<typeof repairBrief>) {
  if (!plan.project || !plan.modelLimit) throw new Error("Missing managed project");
  const files = selected(work, plan.project.share).map(({ path, content }) =>
    ({ path, content, writable: plan.writable.includes(path) }));
  const hints = repair ? [] : judgment ? guidance(judgment, plan) : interactionGuidance(plan, previous);
  const request = JSON.stringify({
    goal: plan.request,
    ...(repair && { repair }),
    ...(hints.length && { outcomeGuidance: hints }),
    ...(plan.reviewPolicy === "strict-v1" && issues.length > 0 && {
      guidance: experienceCodes.filter(code => issues.includes(code)).map(code => experienceAdvice[code]),
    }),
    ...(plan.intent && { build: plan.project.build ?? null }),
    outcomes: plan.criteria.map((rule, i) => ({
      // Never relay model-authored case text to a writer. It may contain an answer.
      expectation: plan.intent && i < plan.project!.checks.length + Number(!!plan.project!.build)
        ? rule.id === "compile" ? "Compile successfully." :
        plan.intent.categories[i - Number(!!plan.project!.build)] + " behavior" : rule.expectation,
      result: previous?.review.evidence.find(e => e.criterionId === rule.id)?.outcome ?? "unknown",
    })),
  });
  if (Buffer.byteLength(JSON.stringify({ request, files })) > 480 * 1024) throw new Error("Project model input too large");
  return { files, request };
}
