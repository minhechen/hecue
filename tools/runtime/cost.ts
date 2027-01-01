import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { totals } from "@hecue/kernel";
import { load } from "./journal.ts";
import { report } from "./report.ts";

// This command reads completed or stopped task journals. It has no grant,
// mutation or dispatch path. Only the operator can supply external prices.
function requireCost(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function fields(value: unknown, keys: string): asserts value is Record<string, unknown> {
  const expected = keys.split(" ");
  requireCost(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k => Object.hasOwn(value, k)),
    "Unexpected cost fields. Generate a new cost template.");
}

function amount(value: unknown): number {
  requireCost(typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
    "Use nonnegative whole USD micros within the safe integer range");
  return value;
}

function readFile(path: string) {
  try {
    const stat = lstatSync(path);
    if (stat.isFile() && stat.size <= 512 * 1024) {
      const raw = readFileSync(path);
      const manifest: unknown = JSON.parse(raw.toString("utf8"));
      return { manifest, sha256: createHash("sha256").update(raw).digest("hex") };
    }
  } catch { /* Do not echo private record contents or paths. */ }
  throw new Error("Use a regular JSON cost file up to 512 KiB");
}

async function journals(home: string, ids: unknown[]) {
  requireCost(ids.length > 0 && ids.length <= 128, "Use 1 to 128 tasks per cost report");
  const tasks = new Set<string>(), attempts = new Set<string>();
  const records = [];
  for (const id of ids) {
    requireCost(typeof id === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(id), "Invalid task ID");
    requireCost(!tasks.has(id), "Duplicate cost task");
    tasks.add(id);
    const root = join(home, id);
    requireCost(lstatSync(home, { throwIfNoEntry: false })?.isDirectory() &&
      lstatSync(root, { throwIfNoEntry: false })?.isDirectory(), "Invalid cost task directory");
    for (const suffix of ["", "-shm", "-wal", "-journal"]) {
      const file = lstatSync(join(root, "state.sqlite" + suffix), { throwIfNoEntry: false });
      requireCost(file ? file.isFile() : suffix, "Missing or invalid cost journal");
    }
    const history = await load(root);
    const { plan, charges } = history.state;
    requireCost(plan.taskId === id, "Cost journal belongs to a different task");
    const launches = charges.filter(c => c.status !== "void").map(({ attemptId }) => {
      requireCost(!attempts.has(attemptId), "Duplicate launch across cost tasks");
      attempts.add(attemptId);
      return { attemptId, feeMicros: plan.writerId === "local-writer" ? 0 : null };
    });
    records.push({ root, history, entry: { taskId: id, digest: history.digest, acceptedBuildId: null,
      launches, computeMicros: null, humanMicros: null, directMicros: null } });
  }
  return records;
}

export async function cost(home: string, args: string[]) {
  if (args[0] === "template") {
    const records = await journals(home, args.slice(1));
    return { protocolVersion: 1, currency: "USD", maxPerSuccessMicros: null, tasks: records.map(r => r.entry) };
  }
  const check = args.length === 2 && args[1] === "--check";
  requireCost(args.length === 1 || check, "Use cost template ID [ID ...] or cost FILE.json [--check]");
  const { manifest, sha256 } = readFile(args[0]!);
  fields(manifest, "protocolVersion currency maxPerSuccessMicros tasks");
  requireCost(manifest.protocolVersion === 1 && manifest.currency === "USD" &&
    Array.isArray(manifest.tasks) && manifest.tasks.length, "Expected a version 1 USD cost report with tasks");
  const ceiling = manifest.maxPerSuccessMicros === null ? null : amount(manifest.maxPerSuccessMicros);
  const tasks = manifest.tasks.map((task: unknown) => {
    fields(task, "taskId digest acceptedBuildId launches computeMicros humanMicros directMicros");
    return task;
  });
  const records = await journals(home, tasks.map(t => t.taskId));
  const known = { providerMicros: 0, computeMicros: 0, humanMicros: 0, directMicros: 0 };
  let accepted = 0, missingAmounts = 0, active = 0, knownMicros = 0;
  const overBudgetRows: number[] = [];
  function add(field: keyof typeof known, value: unknown) {
    if (value === null) missingAmounts++;
    else {
      const micros = amount(value);
      knownMicros = amount(knownMicros + micros);
      known[field] += micros;
    }
  }
  for (const [index, { root, history, entry }] of records.entries()) {
    const task = tasks[index]!;
    const before = knownMicros;
    requireCost(task.digest === history.digest, "Stale cost record. Regenerate the template and reconcile charges.");
    if (history.state.active) active++;
    if (task.acceptedBuildId !== null) {
      const result = report(root, history);
      requireCost(typeof task.acceptedBuildId === "string" && result.delivery === "verified project scope" &&
        result.status === "passed" && !result.suspended && !history.state.controlDiscrepancy &&
        result.builds.at(-1)?.buildId === task.acceptedBuildId, "Acceptance requires the current verified project build");
      accepted++;
    }
    const expected = new Map(entry.launches.map(l => [l.attemptId, l.feeMicros]));
    requireCost(Array.isArray(task.launches) && task.launches.length === expected.size,
      "Include every non-void launch once, including failed attempts");
    for (const launch of task.launches) {
      fields(launch, "attemptId feeMicros");
      requireCost(typeof launch.attemptId === "string" && expected.has(launch.attemptId), "Unknown or duplicate launch");
      requireCost(expected.get(launch.attemptId) !== 0 || launch.feeMicros === 0, "Local provider fees must be zero");
      expected.delete(launch.attemptId);
      add("providerMicros", launch.feeMicros);
    }
    for (const field of ["computeMicros", "humanMicros", "directMicros"] as const) add(field, task[field]);
    // Compare the observed subtotal, never the internal reserved launch rates.
    const allocation = history.state.plan.modelLimit?.allocation;
    if (allocation && knownMicros - before > allocation.limitMicros) overBudgetRows.push(index + 1);
  }
  const usage = totals(records.flatMap(r => r.history.state.charges));
  const totalMicros = active || missingAmounts || !usage.usageComplete ? null : knownMicros;
  // Round up only once. Floating-point division near MAX_SAFE_INTEGER can
  // otherwise hide a fractional micro above an inclusive ceiling.
  const perSuccessMicros = totalMicros === null || !accepted ? null :
    Number((BigInt(totalMicros) + BigInt(accepted - 1)) / BigInt(accepted));
  const status = overBudgetRows.length ? "failed" : perSuccessMicros === null || ceiling === null ? "pending"
    : perSuccessMicros <= ceiling ? "passed" : "failed";
  if (check && status !== "passed") process.exitCode = 2;
  return { protocolVersion: 1, currency: "USD", manifestSha256: sha256,
    scope: "Listed journals only. Operator-supplied fees and acceptance. No live spending control.",
    tasks: records.length, accepted, active, calls: usage.calls, unresolved: usage.unknown + usage.reserved,
    knownTokens: usage.totalTokens, missingAmounts, known, knownMicros, totalMicros, perSuccessMicros,
    maxPerSuccessMicros: ceiling, overBudgetRows, status, releaseApproved: false };
}
