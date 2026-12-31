import { readFileSync } from "node:fs";
import { parseReview, type Review } from "@hecue/contracts";
import { assess } from "@hecue/kernel";
import { rehearsePoster } from "../examples/poster.ts";
import { rehearseSettings } from "../examples/settings.ts";

const tasks = {
  poster: {
    request: "Save the original poster without help.",
    id: "F1.file",
    expectation: "The saved file matches the original and its project.",
  },
  settings: {
    request: "Save the daily preference.",
    id: "S1.storage",
    expectation: "The new value persists and the control is unchanged.",
  },
};

function exercise(
  projectId: keyof typeof tasks,
  label: string,
  observation: { passed: boolean | null; detail: string },
) {
  const spec = tasks[projectId];
  const binding = {
    projectId, taskId: projectId + "-check", candidateId: label, buildId: label,
    revision: 1, environmentId: "local-files", attemptId: "attempt-1",
  };
  const criteria: Review["task"]["criteria"][number][] = [{
    id: spec.id, expectation: spec.expectation, required: true,
    reviewerIds: ["fixture-reader"], method: "artifact",
  }];
  if (projectId === "poster") {
    criteria.push({
      id: "U1", expectation: "First-time users find the original unaided.",
      required: true, reviewerIds: ["researcher"], method: "user-observation",
    });
  }

  const review = parseReview({
    protocolVersion: 1,
    mode: "rehearsal",
    task: { ...binding, request: spec.request, writerId: "fixture-writer", criteria },
    evidence: observation.passed === null ? [] : [{
      ...binding, id: label + "-receipt", criterionId: spec.id, method: "artifact",
      reviewerId: "fixture-reader", sourceId: label + "-read",
      outcome: observation.passed ? "met" : "violated", detail: observation.detail,
    }],
  } satisfies Review);

  return { label, detail: observation.detail, review, decision: assess(review) };
}

function rehearse() {
  return [
    ...(["original", "preview", "wrong-project"] as const)
      .map(mode => exercise("poster", mode, rehearsePoster(mode))),
    ...(["persisted", "lost", "unobserved"] as const)
      .map(mode => exercise("settings", mode, rehearseSettings(mode))),
  ];
}

function main(args: string[]) {
  if (args.length === 2 && args[0] === "--review" && args[1]) {
    const raw: unknown = JSON.parse(readFileSync(args[1], "utf8"));
    const result = assess(parseReview(raw));
    console.log(JSON.stringify(result, null, 2));
    return { passed: 0, failed: 1, pending: 3 }[result.status];
  }
  if (args.length && !(args.length === 1 && args[0] === "--json")) {
    throw new Error("Usage: npm run rehearse -- [--json | --review FILE]");
  }

  const records = rehearse();
  if (args[0] === "--json") {
    console.log(JSON.stringify(records, null, 2));
  } else {
    console.log("Hecue | Synthetic rehearsal only. No browser, users or live agents.");
    for (const { label, detail, decision } of records) {
      const checks = decision.findings.map(f => f.criterionId + " " + f.status).join(", ");
      console.log("\n" + decision.status.toUpperCase().padEnd(8), label, "(" + checks + ")");
      console.log("        ", detail);
    }
    console.log("\nU1 needs first-time user observations. File checks alone cannot establish it.");
  }
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (error instanceof SyntaxError) console.error("Invalid JSON review.");
  else console.error(error instanceof Error ? error.message : "Unable to run rehearsal.");
  process.exitCode = 2;
}
