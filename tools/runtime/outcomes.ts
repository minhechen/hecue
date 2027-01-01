import { isDeepStrictEqual } from "node:util";
import type { report } from "./report.ts";

type Report = ReturnType<typeof report>;
type Build = Report["builds"][number];

function comparison(r: Report) {
  if (!r.builds.length) return "unmeasured";
  if (r.phase === "canceled") return "canceled";
  if (r.counterexample) return "counterexample";
  if (r.suspended) return "suspended";
  if (r.active) return "running";
  const stopped = r.interruptions.at(-1);
  if (stopped && stopped.operationId === r.attempts.at(-1)?.id) return "interrupted";
  if (r.builds.some(b => b.missing.length)) return "missing-evidence";
  if (r.builds.some(b => b.quality && "judgment" in b.quality && b.quality.judgment?.uncertain)) return "inconclusive";
  if (r.builds.some(b => b.mode !== r.mode || b.taskId !== r.taskId || b.projectId !== r.plan.projectId ||
    b.revision !== r.plan.revision || b.environmentId !== r.plan.environmentId ||
    b.review.task.request !== r.plan.request || b.review.task.writerId !== r.plan.writerId ||
    !isDeepStrictEqual(b.review.task.criteria, r.plan.criteria))) return "different-scope";
  return r.builds.length === 1 ? "baseline-only" : "compared";
}

// Only the assessed findings identify eligible evidence. Raw observations may
// include excluded reviews, project text or output from an unrelated build.
function reference(b?: Build) {
  if (!b) return null;
  return { buildId: b.buildId, attemptId: b.attemptId, evidence: Object.fromEntries(
    b.findings.filter(f => f.evidenceIds.length).map(f => [f.criterionId, f.evidenceIds])) };
}

// Link each eligible reading to its own files. Do not embed private project
// output, or link a file simply because its name resembles the criterion.
export function evidenceFiles(r: Report) {
  return r.builds.flatMap(build => {
    const sources = new Map(build.review.evidence.map(e => [e.id, e.sourceId]));
    return build.findings.flatMap(finding => {
      const eligible = new Set(finding.evidenceIds.map(id => sources.get(id)));
      const files = build.artifacts.filter(a => a.sourceId && eligible.has(a.sourceId) && !build.missing.includes(a.file))
        .map(({ file, sha256 }) => ({ file, sha256 }));
      return files.length ? [{ buildId: build.buildId, criterion: finding.criterionId, status: finding.status, files }] : [];
    });
  });
}

export function outcomes(r: Report) {
  const state = comparison(r);
  const first = r.builds[0], latest = r.builds.at(-1);
  const quality = latest?.quality;
  const before = new Map(state === "compared" ? first!.findings.map(f => [f.criterionId, f.status]) : []);
  type Status = Build["findings"][number]["status"];
  const ids = (now: Status, then?: Status) => (latest?.findings ?? [])
    .filter(f => f.status === now && (!then || before.get(f.criterionId) === then)).map(f => f.criterionId);
  return {
    taskId: r.taskId, mode: r.mode, phase: r.phase, status: r.status, delivery: r.delivery, comparison: state,
    ...(r.counterexample && { counterexample: r.counterexample }),
    improved: ids("passed", "failed"), regressed: ids("failed", "passed"), preserved: ids("passed", "passed"),
    passed: ids("passed"), failed: ids("failed"), pending: ids("pending"),
    baseline: reference(first), latest: reference(latest),
    ...(quality && { review: {
      policy: quality.policy, acceptance: quality.acceptance, experience: quality.experience,
      cases: quality.cases.filter(c => c.sensitivity !== "sensitive" || c.findings.length)
        .map(c => ({ id: c.id, sensitivity: c.sensitivity, issues: c.findings.map(f => f.code) })),
    } }),
    limits: [r.mode === "rehearsal" ? "Synthetic rehearsal only." : "Only the declared checks were evaluated.",
      "Human acceptance and release approval remain open."],
    releaseApproved: false,
  } as const;
}

const withheld = {
  counterexample: "A confirmed defect passed the original checks. Delivery is blocked.",
  canceled: "Task canceled.", suspended: "Task suspended.", running: "Measurement in progress.",
  interrupted: "Last attempt interrupted.", "missing-evidence": "Evidence is incomplete.",
  inconclusive: "Outcome review was inconclusive.", "different-scope": "Check scope changed.",
};

export function outcomeLines(r: Report): string[] {
  const o = outcomes(r);
  if (o.comparison === "unmeasured") return [];
  if (o.comparison !== "compared" && o.comparison !== "baseline-only") {
    return [withheld[o.comparison] + " No comparison available."];
  }
  const lines = [(o.comparison === "compared" ? "Latest checks" : "Baseline checks") +
    " · " + o.passed.length + " passed · " + o.failed.length + " failed · " + o.pending.length + " pending"];
  function add(label: string, ids: string[]) {
    const list = ids.join(", ");
    if (list) lines.push(label + " · " + (list.length <= 72 ? list : ids.length === 1 ? "1 check" : ids.length + " checks"));
  }
  add("Failed → passed", o.improved);
  add("Passed → failed", o.regressed);
  add("Failed", o.failed.filter(id => !o.regressed.includes(id)));
  add("Passed on both", o.preserved);
  add("Pending", o.pending);
  if (o.review) {
    add("Check sensitivity needs review", o.review.cases
      .filter(c => c.sensitivity !== "sensitive" && c.sensitivity !== "deferred").map(c => c.id));
    add("Experience findings", o.review.cases.filter(c => c.issues.length).map(c => c.id));
  }
  return lines;
}
