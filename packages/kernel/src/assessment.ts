import type { GrantCheck, Observation, Review } from "@hecue/contracts";

type Status = "passed" | "failed" | "pending";
type Criterion = Review["task"]["criteria"][number];

function exclusion(task: Review["task"], rule: Criterion | undefined, item: Observation) {
  if (!rule) return "unknown criterion";
  if (item.projectId !== task.projectId || item.taskId !== task.taskId) return "different task";
  if (item.candidateId !== task.candidateId || item.buildId !== task.buildId) return "different build";
  if (item.attemptId !== task.attemptId) return "different attempt";
  if (item.environmentId !== task.environmentId) return "different environment";
  if (item.revision !== task.revision) return "different criteria revision";
  if (item.reviewerId === task.writerId) return "writer cannot review";
  if (!rule.reviewerIds.includes(item.reviewerId)) return "unexpected reviewer";
  if (item.method !== rule.method) return "wrong observation method";
  return undefined;
}

function finding(rule: Criterion, evidence: Observation[]) {
  const outcomes = new Set(evidence.map(item => item.outcome));
  const result = (status: Status, reason: string) => ({
    criterionId: rule.id,
    required: rule.required,
    status,
    reason,
    evidenceIds: evidence.map(item => item.id).sort(),
  });

  if (!outcomes.size) return result("pending", "Collect an eligible observation.");
  if (outcomes.size > 1 && rule.method === "design-review") {
    return result("pending", "Resolve the conflicting design findings.");
  }
  if (outcomes.has("violated")) return result("failed", "Review the observed violation.");
  if (outcomes.has("unavailable")) return result("pending", "Collect the missing direct observation.");
  if (rule.reviewerIds.some(id => !evidence.some(item => item.reviewerId === id))) {
    return result("pending", "Collect the remaining assigned reviews.");
  }
  return result("passed", "All eligible observations met this criterion.");
}

// Evaluate only the supplied observations. No clock, I/O, dispatch or access to mutable task state.
export function assess({ task, evidence, mode, protocolVersion }: Review) {
  const rules = new Map(task.criteria.map(rule => [rule.id, rule]));
  const eligible = new Map<string, Observation[]>();
  const excluded: { id: string; reason: string }[] = [];
  for (const item of evidence) {
    const reason = exclusion(task, rules.get(item.criterionId), item);
    if (reason) {
      excluded.push({ id: item.id, reason });
      continue;
    }
    const items = eligible.get(item.criterionId) ?? [];
    items.push(item);
    eligible.set(item.criterionId, items);
  }

  const findings = task.criteria.map(rule => finding(rule, eligible.get(rule.id) ?? []));
  const required = findings.filter(item => item.required);
  let status: Status = "passed";
  if (!required.length || required.some(item => item.status === "pending")) status = "pending";
  if (required.some(item => item.status === "failed")) status = "failed";
  return {
    protocolVersion, mode, projectId: task.projectId, taskId: task.taskId,
    candidateId: task.candidateId, buildId: task.buildId, attemptId: task.attemptId,
    environmentId: task.environmentId, revision: task.revision,
    status,
    findings,
    excluded: excluded.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    ...(required.length === 0 && { reason: "Define at least one required criterion." }),
  };
}

// A scope and budget exercise. This result never authorizes a real effect.
export function checkGrant({ grant, request, nowMs }: GrantCheck) {
  if (grant.revoked) return "revoked";
  if (nowMs < grant.validFromMs || nowMs >= grant.expiresAtMs) return "inactive";
  for (const key of ["grantId", "projectId", "taskId", "actorId", "action", "targetId"] as const) {
    if (grant[key] !== request[key]) return "outside-scope";
  }
  if (request.durationMs > grant.expiresAtMs - nowMs) return "expires-during-action";
  if (request.durationMs > grant.remainingMs - grant.reserveMs) return "insufficient-budget";
  return "within-scope";
}
