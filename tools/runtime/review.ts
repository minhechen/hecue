import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseReview } from "@hecue/contracts";
import { transition, type Receipt } from "@hecue/kernel";
import { rehearseFirstUse } from "../../examples/first-use.ts";
import { manifest } from "../host/workspace.ts";
import { checkReceipt, describe, sha } from "./evidence.ts";
import { append, load, type History } from "./journal.ts";

// Synthetic choices keep names, free-form participant notes and arbitrary verdicts out of the journal.
const actions = ["open-blue", "open-other", "no-action"] as const;
const outcomes = ["original", "declared-wrong-file", "declared-no-file", "abandoned", "timeout"] as const;
const preferences = ["A", "B", "tie", "neither", "unable-to-judge"] as const;
const cues = {
  hierarchy: ["Original is the only filled action.", "Preview competes with the original."],
  clarity: ["Labels align and spacing separates actions.", "Labels run into adjacent controls."],
  layout: ["Loading, failure and retry remain readable.", "Retry text is clipped."],
} as const;

function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function object(value: unknown): asserts value is Record<string, unknown> {
  requireValue(value && typeof value === "object" && !Array.isArray(value), "Expected a review object");
}

function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  const match = choices.find(item => item === value);
  requireValue(match, "Choose one of the listed observations");
  return match;
}

function resource(receipt: Receipt, criterionId: string, width: number, name: string) {
  const source = receipt.review.evidence.find(item =>
    item.criterionId === criterionId && item.method === "artifact");
  const prefix = `${receipt.review.task.attemptId}/evidence/poster-${criterionId}-${width}-`;
  const matches = receipt.artifacts.filter(item => item.sourceId === source?.sourceId
    && item.file.startsWith(prefix) && item.file.endsWith("/" + name));
  requireValue(source && matches.length === 1, "Missing or ambiguous reference to " + name);
  return matches[0]!.file;
}

export function template(history: History, criterionId: string) {
  const { active, phase, receipts, grant } = history.state;
  const receipt = receipts.at(-1);
  requireValue(receipt && !active && !history.state.suspended && phase !== "canceled" && grant, "No eligible build");
  const { task, evidence } = receipt.review;
  const { projectId, taskId, candidateId, buildId, revision, attemptId, environmentId } = task;
  const rule = task.criteria.find(item => item.id === criterionId);
  requireValue(projectId === "poster" && rule && (
    (criterionId === "U1" && rule.method === "user-observation")
    || (criterionId === "V1" && rule.method === "design-review")
  ), "Choose an assigned U1 or V1 review");
  const reviewerId = rule.reviewerIds.find(id => id !== task.writerId &&
    !evidence.some(item => item.criterionId === criterionId && item.reviewerId === id));
  requireValue(reviewerId, "No remaining independent reviewer");
  const binding = {
    protocolVersion: 1, mode: "rehearsal", synthetic: true, projectId, taskId, candidateId,
    buildId, revision, attemptId, environmentId, reviewerId, method: rule.method,
  };
  if (criterionId === "U1") {
    return {
      ...binding, criterionId, limitMs: 60000, width: 390, actions: [...actions], outcomes: [...outcomes],
      observation: resource(receipt, "F1", 390, "record.json"),
      sessions: Array.from({ length: 5 }, (_, i) => ({
        id: `${attemptId}-slot-${i + 1}`, firstAction: null, wrongSelections: null,
        elapsedMs: null, assisted: null, outcome: null,
      })),
    } as const;
  }
  return {
    ...binding, criterionId: "V1", referencesAccepted: false, preferences: [...preferences], preference: null,
    dimensions: [1440, 390].flatMap(width => Object.entries(cues).map(([dimension, references]) => {
      const layout = dimension === "layout";
      const source = layout ? "F2" : "F1";
      return {
        width, dimension, references: [...references], cue: null,
        screenshot: resource(receipt, source, width, layout ? "failure.png" : "result.png"),
        trace: resource(receipt, source, width, "trace.zip"),
      };
    })),
  } as const;
}

type Form = ReturnType<typeof template>;

function scoreUsers(root: string, receipt: Receipt, form: Extract<Form, { criterionId: "U1" }>,
  input: Record<string, unknown>) {
  const rows = input.sessions;
  requireValue(Array.isArray(rows) && rows.length === 5, "Five synthetic sessions required");
  const sessions = form.sessions.map(({ id }, index) => {
    const row: unknown = rows[index];
    object(row);
    const { elapsedMs, assisted, wrongSelections } = row;
    const firstAction = choice(row.firstAction, actions);
    const outcome = choice(row.outcome, outcomes);
    requireValue(typeof elapsedMs === "number" && typeof assisted === "boolean"
      && typeof wrongSelections === "number" && Number.isSafeInteger(wrongSelections)
      && wrongSelections >= Number(firstAction === "open-other"), "Invalid timing or action record");
    requireValue(firstAction !== "no-action" || (wrongSelections === 0 &&
      (outcome === "abandoned" || outcome === "timeout" || outcome === "declared-no-file")),
    "A saved file requires an action");
    return { id, firstAction, elapsedMs, assisted, wrongSelections, outcome };
  });
  requireValue(isDeepStrictEqual(input, { ...form, sessions }), "Unexpected or stale U1 fields");
  if (sessions.some(row => row.outcome === "original")) {
    const record = JSON.parse(readFileSync(join(root, form.observation), "utf8"));
    const saved = resource(receipt, "F1", 390, "saved-1.svg");
    requireValue(record.buildId === form.buildId && record.viewport.width === 390 &&
      record.criterionId === "F1" && record.problems.length === 0 && record.saved.length === 1 &&
      record.saved[0].sha256 === record.manifest.sha256 &&
      record.manifest.sha256 === describe(root, saved).sha256, "Original lacks narrow F1 verification");
  }
  const result = rehearseFirstUse(sessions, form.limitMs);
  return {
    met: result.status === "passed",
    detail: `Synthetic first use. ${result.successes}/5 unaided within 60 seconds. ${result.mistakes} mistaken completions.`,
  };
}

function scoreDesign(form: Extract<Form, { criterionId: "V1" }>, input: Record<string, unknown>) {
  const rows = input.dimensions;
  requireValue(Array.isArray(rows) && rows.length === form.dimensions.length,
    "Review all three dimensions at both widths");
  const preference = choice(input.preference, preferences);
  const problems: string[] = [];
  const dimensions = form.dimensions.map((item, index) => {
    const row: unknown = rows[index];
    object(row);
    const cue = choice(row.cue, item.references);
    if (cue === item.references[1]) problems.push(`${item.width}px ${item.dimension}. ${cue}`);
    return { ...item, cue };
  });
  requireValue(isDeepStrictEqual(input, { ...form, referencesAccepted: true, dimensions, preference }),
    "Confirm the references and preserve the V1 binding and locations");
  return {
    met: !problems.length,
    detail: `Synthetic design review. ${problems.join(" ") || "All six observations match."} Preference ${preference}.`,
  };
}

export async function attachReview(root: string, history: History, submitted: unknown): Promise<History> {
  const input: unknown = structuredClone(submitted);
  object(input);
  requireValue(typeof input.criterionId === "string", "Missing criterion");
  const current = await load(root);
  requireValue(history.digest === current.digest && history.sequence === current.sequence, "Stale task history");
  const form = template(current, input.criterionId);
  const receipt = current.state.receipts.at(-1)!;
  const { attemptId, criterionId, method, reviewerId } = form;
  const attempt = join(root, attemptId);
  requireValue(lstatSync(attempt).isDirectory() && manifest(join(attempt, "build")) === receipt.manifest
    && describe(root, attemptId + "/build/index.html").sha256 === form.buildId, "Build drift");
  requireValue(!checkReceipt(root, receipt).missing.length, "Recheck unavailable evidence first");
  const result = form.criterionId === "U1" ? scoreUsers(root, receipt, form, input) : scoreDesign(form, input);
  const sourceId = randomUUID();
  const { criteria, request, writerId, ...binding } = receipt.review.task;
  const observation = {
    ...binding, id: sourceId, sourceId, criterionId, reviewerId, method,
    outcome: result.met ? "met" : "violated", detail: result.detail,
  };
  const review = parseReview({ ...receipt.review, evidence: [...receipt.review.evidence, observation] });
  const payload = Buffer.from(JSON.stringify(input, null, 2));
  const file = `${attemptId}/reviews/${sourceId}.json`;
  const artifact = { file, sourceId, sha256: sha(payload), bytes: payload.length };
  const event = { type: "reviewed", review, artifact } as const;
  transition(current.state, event);
  requireValue(current.state.grant && current.state.grant.expires > Date.now(), "Review grant expired");
  const directory = join(attempt, "reviews");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  requireValue(lstatSync(directory).isDirectory(), "Invalid review directory");
  writeFileSync(join(root, file), payload, { flag: "wx", flush: true, mode: 0o600 });
  requireValue(isDeepStrictEqual(describe(root, file, sourceId), artifact), "Review artifact changed");
  try {
    return await append(root, current, event);
  } catch (error) {
    // On a competing write, remove only our unregistered payload. Preserve it if commit is unknown.
    const latest = await load(root).catch(() => undefined);
    if (latest && !latest.events.some(e => e.type === "reviewed" && e.artifact.file === file)
      && describe(root, file).sha256 === artifact.sha256) unlinkSync(join(root, file));
    throw error;
  }
}
