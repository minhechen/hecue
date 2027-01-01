import { join } from "node:path";
import { lstatSync, writeFileSync } from "node:fs";
import { createDestination, deliverProject, deliverySummary } from "./deliver.ts";
import { manifest } from "../host/workspace.ts";
import { load, type History } from "./journal.ts";
import { report } from "./report.ts";
import { executeManaged } from "./run.ts";
import { schedule, stalledAdvice } from "./schedule.ts";

function record(directory: string, name: string, value: object) {
  writeFileSync(join(directory, name), JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600, flush: true });
}

// A fresh grant is the boundary of the unattended run. Keep every charge,
// including interrupted attempts. Never renew a grant or restart a stopped task.
export async function completeTask(root: string, initial: History, requested: string, approved: boolean) {
  if (!approved) throw new Error("Use --approve to run the approved task and replay delivery");
  const { plan } = initial.state;
  if (initial.events.map(e => e.type).join() !== "planned,approved" || !initial.state.grant?.model ||
      plan.intent?.stage !== "mapped" || plan.recheck !== "once" || !plan.outcomeReview || !plan.modelLimit ||
      schedule(root, initial.state).step !== "design" || (await load(root)).digest !== initial.digest) {
    throw new Error("Use a fresh, approved outcome-review task with sufficient budget");
  }
  if (lstatSync(join(root, "complete-start.json"), { throwIfNoEntry: false })) {
    throw new Error("This task already started. Inspect its journal and reconcile any interrupted work before proceeding.");
  }
  if (manifest(join(root, "input")) !== plan.inputDigest) {
    throw new Error("Planning input changed. Inspect the selected files before starting a new task.");
  }
  const destination = createDestination(root, requested);
  const start = { protocolVersion: 1, taskId: plan.taskId, inputDigest: plan.inputDigest,
    initialDigest: initial.digest, limit: plan.modelLimit, startedAt: Date.now() };
  record(root, "complete-start.json", start);
  record(destination, "start.json", start);
  let history = initial;
  let failure: string | undefined;
  let receipt: Awaited<ReturnType<typeof deliverProject>> | undefined;
  try {
    history = await executeManaged(root, initial);
    const data = report(root, history);
    if (data.status === "passed" && data.phase === "finished" && data.execution?.operatorEvents === 0 &&
        data.meter?.usageComplete && history.events.some(e => e.type === "judged")) {
      receipt = await deliverProject(root, history, join(destination, "delivery"), true);
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : "Execution interrupted";
    history = await load(root);
  }
  const data = report(root, history);
  const reason = failure ?? schedule(root, history.state).reason;
  const next = reason === "repeated-action" ? stalledAdvice
    : failure && data.phase === "finished" && data.status === "passed"
      ? "No verified delivery. Inspect the failure and partial files before trying deliver in a new directory."
      : data.next;
  const result = { ...start, endedAt: Date.now(), digest: data.digest, phase: data.phase,
    status: receipt ? "delivered" : "stopped", releaseApproved: false,
    reason, meter: data.meter,
    execution: data.execution, steps: data.attempts.map(a => a.kind),
    ...(receipt ? { ...deliverySummary(data), buildId: receipt.buildId, bundleDigest: receipt.manifest,
      restored: receipt.restored, report: join(receipt.bundle, "REPORT.md") }
      : { next, humanAcceptance: "pending" as const }) };
  record(destination, "result.json", result);
  return result;
}
