export type BuildSummary = Readonly<{
  buildId: string;
  status: "passed" | "pending" | "failed";
}>;

export type ReportSummary = Readonly<{
  protocolVersion: 1;
  mode: "rehearsal" | "project";
  taskId: string;
  phase: string;
  status?: BuildSummary["status"];
  builds: readonly BuildSummary[];
}>;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid report record");
  return value as Record<string, unknown>;
}

function label(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value)) {
    throw new Error("Invalid report identifier");
  }
  return value;
}

function result(status: unknown, level: "task" | "build") {
  if (status !== "passed" && status !== "pending" && status !== "failed") throw new Error("Invalid " + level + " status");
  return status;
}

/**
 * Read a parsed version 1 report with `import { readReport } from "hecue/sdk"`.
 * Returns an immutable display summary detached from the input. Throws on incompatible
 * records. Setting latestOnly to true selects the final build in recorded order
 * after validating every build. The task status remains independent.
 * No fields in this summary authorize an action or certify the evidence.
 */
export function readReport(input: unknown, options: Readonly<{ latestOnly?: boolean }> = {}): ReportSummary {
  const { latestOnly = false } = record(options);
  if (typeof latestOnly !== "boolean") throw new Error("Invalid latestOnly option");
  const report = record(input);
  if (report.protocolVersion !== 1) throw new Error("Unsupported report protocol version");
  const { mode, phase, taskId } = report;
  if ((mode !== "rehearsal" && mode !== "project") || !Array.isArray(report.builds)) {
    throw new Error("Invalid rehearsal or project report");
  }
  // Earlier display-only records can have a review phase and no aggregate status.
  if (typeof phase !== "string" ||
      !["planning", "ready", "running", "waiting", "finished", "canceled", "review"].includes(phase)) {
    throw new Error("Invalid report phase");
  }
  const builds = Array.from(report.builds, (entry): BuildSummary => {
    const { buildId, status } = record(entry);
    return Object.freeze({ buildId: label(buildId), status: result(status, "build") });
  });
  return Object.freeze({
    protocolVersion: 1, mode, taskId: label(taskId), phase,
    ...(Object.hasOwn(report, "status") && { status: result(report.status, "task") }),
    builds: Object.freeze(latestOnly ? builds.slice(-1) : builds),
  });
}
