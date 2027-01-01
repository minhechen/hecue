import { constants, copyFileSync, linkSync, lstatSync, mkdirSync, realpathSync, rmSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { totals, type Artifact, type Event, type State } from "@hecue/kernel";
import { manifest, snapshot } from "../host/workspace.ts";
import { environment } from "../project/plan.ts";
import { checkReceipt, describe } from "./evidence.ts";
import { append, load, type History } from "./journal.ts";
import { collect } from "./observe.ts";
import { verifySources } from "./sources.ts";

type Attempt = Extract<Event, { type: "remeasured" }>["attempts"][number];

function timeLeft(state: State, now: number) {
  const { totalMs, reserveMs } = state.plan.budget;
  return Math.min(totalMs - state.spentMs - reserveMs, (state.grant?.expires ?? 0) - now, 300000);
}

// An absent file has a known expected digest. A different file, a changed
// build, or a missing model opinion always needs a separate investigation.
function missing(root: string, state: State): Attempt[] {
  const { plan, phase } = state;
  if (!plan.project || (phase !== "ready" && phase !== "finished") || state.suspended || state.active ||
      !state.grant || state.controlDiscrepancy || state.counterexample || !totals(state.charges).usageComplete ||
      timeLeft(state, Date.now()) <= 0 || environment(plan.project.checks, plan.project.build) !== plan.environmentId) return [];
  const attempts: Attempt[] = [];
  for (const receipt of state.receipts) {
    const { attemptId, buildId } = receipt.review.task;
    const files = checkReceipt(root, receipt, plan.inputDigest).missing;
    if (!files.length) continue;
    if (state.remeasurements?.some(r => r.attempts.some(a => a.attemptId === attemptId))) return [];
    const artifacts: Artifact[] = [];
    for (const file of files) {
      const artifact = receipt.artifacts.find(a => a.file === file);
      const source = receipt.review.evidence.find(e => e.sourceId === artifact?.sourceId);
      if (!artifact || source?.method !== "artifact" || file.endsWith(".judgment.json") ||
          artifact.sourceId !== attemptId + "." + source.criterionId ||
          ![".json", ".png", ".review.png", ".download"].some(ext =>
            file === attemptId + "/evidence/" + source.criterionId + ext) ||
          lstatSync(join(root, file), { throwIfNoEntry: false }) ||
          realpathSync(join(root, dirname(file))) !== join(realpathSync(root), dirname(file))) return [];
      artifacts.push(artifact);
    }
    attempts.push({ attemptId, buildId, artifacts });
  }
  return attempts;
}

export function canRestore(root: string, state: State): boolean {
  try { return missing(root, state).length > 0; } catch { return false; }
}

async function repeat(root: string, stage: string, state: State, attempts: Attempt[], signal: AbortSignal) {
  const { plan } = state;
  const input = join(stage, "input");
  if (snapshot(join(root, "input"), input) !== plan.inputDigest) return false;
  for (const { attemptId, buildId } of attempts) {
    signal.throwIfAborted();
    const receipt = state.receipts.find(r => r.review.task.attemptId === attemptId)!;
    const dir = join(stage, attemptId);
    const work = join(dir, "build");
    const output = join(dir, "evidence");
    mkdirSync(output, { recursive: true, mode: 0o700 });
    if (snapshot(join(root, attemptId, "build"), work) !== buildId) return false;
    // Existing patches and opinions are copied solely to check the recorded
    // evidence chain against fresh readings. They never run as observers.
    for (const a of receipt.artifacts) {
      if (a.file === receipt.patch || a.file.endsWith(".judgment.json")) {
        copyFileSync(join(root, a.file), join(stage, a.file), constants.COPYFILE_EXCL);
      }
    }
    await collect(plan, work, output, buildId, signal, undefined, input);
    if (manifest(work) !== buildId || manifest(input) !== plan.inputDigest ||
        checkReceipt(stage, receipt).missing.length) return false;
    verifySources(stage, receipt, plan);
  }
  return true;
}

// Repeat the frozen observations on private copies. One journal event pays
// for the whole group and binds the files before any of them become visible.
// An interrupted publish leaves missing evidence blocked by the usual checks.
export async function restoreMissing(root: string, history: History): Promise<History> {
  if (!canRestore(root, history.state)) return history;
  const current = await load(root);
  if (current.digest !== history.digest) throw new Error("Task changed before remeasurement");
  const { state } = current;
  const attempts = missing(root, state);
  const started = Date.now();
  const limit = timeLeft(state, started);
  if (!attempts.length || limit <= 0) return history;
  const stage = join(root, ".remeasure-" + current.digest);
  mkdirSync(stage, { mode: 0o700 });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, limit);
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  let polling = false, observing = true;
  const monitor = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      if ((await load(root)).digest !== current.digest && observing) cancel();
    } catch { if (observing) cancel(); } finally { polling = false; }
  }, 500);
  try {
    let matched = false;
    try {
      matched = await repeat(root, stage, current.state, attempts, controller.signal);
    } catch (error) {
      if (error instanceof Error && error.message.includes("termination unconfirmed")) throw error;
    }
    observing = false;
    clearInterval(monitor);
    if (controller.signal.aborted || !isDeepStrictEqual(missing(root, state), attempts)) {
      throw new Error("Remeasurement interrupted or task evidence changed");
    }
    const next = await append(root, current, {
      type: "remeasured", grant: state.grant!.id, revision: state.plan.revision, started,
      elapsedMs: Math.max(1, Date.now() - started), attempts, matched,
    });
    if (!matched) return next;
    if ((await load(root)).digest !== next.digest || controller.signal.aborted ||
        !isDeepStrictEqual(missing(root, state), attempts)) throw new Error("Task changed during remeasurement");
    for (const { artifacts } of attempts) {
      for (const a of artifacts) {
        const source = join(stage, a.file);
        if (!isDeepStrictEqual(describe(stage, a.file, a.sourceId), a) ||
            realpathSync(dirname(join(root, a.file))) !== join(realpathSync(root), dirname(a.file))) {
          throw new Error("Remeasured evidence drift");
        }
        linkSync(source, join(root, a.file));
        unlinkSync(source);
      }
    }
    return next;
  } finally {
    clearInterval(monitor);
    clearTimeout(timer);
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
    rmSync(stage, { recursive: true, force: true });
  }
}
