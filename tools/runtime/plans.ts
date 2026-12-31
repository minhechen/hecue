import { parsePlan, type Plan } from "@hecue/contracts";
import { observePoster } from "../web/poster.ts";
import { observeSettings } from "../web/settings.ts";

export const scenarios = {
  poster: {
    request: "Make the original poster easy to save and recover from a failed download.",
    checks: [
      ["F1", "Download one correct original at both widths.", "artifact"],
      ["F2", "A failed download can be retried exactly once.", "artifact"],
      ["U1", "First-time users save the original without help.", "user-observation"],
      ["V1", "The action and failure states remain visually clear.", "design-review"],
    ],
    hypothesis: "The download points to the preview asset.",
    prediction: "The selected file matches the original manifest at both widths.",
    before: 'const downloadVariant = "preview";',
    after: 'const downloadVariant = "original";',
    observe: observePoster,
  },
  settings: {
    request: "Save a digest preference durably and communicate rejected changes.",
    checks: [
      ["S1", "The preference survives refresh and a fresh sign-in.", "artifact"],
      ["S2", "A refused save leaves both accounts unchanged.", "artifact"],
    ],
    hypothesis: "The save request sends the previous value.",
    prediction: "A new session reads the selected value and the control account is unchanged.",
    before: "body: JSON.stringify({ digest: saved })",
    after: "body: JSON.stringify({ digest: selected })",
    observe: observeSettings,
  },
} as const;

export function scenario(name: string) {
  if (name !== "poster" && name !== "settings") throw new Error("Choose poster or settings");
  return scenarios[name];
}

export function makePlan(projectId: string, taskId: string, inputDigest: string, writer = "fixture", modelLimit?: Plan["modelLimit"]): Plan {
  if ((writer === "codex") !== Boolean(modelLimit)) throw new Error("Managed plans require an explicit call limit");
  const { request, checks } = scenario(projectId);
  return parsePlan({
    protocolVersion: 1, mode: "rehearsal", projectId, taskId, request, revision: 1, ...(modelLimit && { modelLimit }),
    environmentId: "chromium-149.0.7827.55", writerId: writer + "-writer", inputDigest,
    goals: checks.map(([id]) => id),
    criteria: checks.map(([id, expectation, method]) => ({
      id, expectation, required: true, method, reviewerIds: [method === "artifact" ? "browser" : "reviewer"],
    })),
    steps: checks.map(([id, , skill], i) => ({
      id, goal: id, criterionId: id, skill, after: i ? [checks[i - 1]![0]] : [],
    })),
    budget: { totalMs: 1800000, reserveMs: 300000, maxBuilds: 3 },
    writable: ["index.html"],
  });
}
