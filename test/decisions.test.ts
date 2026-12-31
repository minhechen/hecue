import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReview, type Observation, type Review } from "@hecue/contracts";
import { assess } from "@hecue/kernel";
import { rehearseFirstUse } from "../examples/first-use.ts";
import { rehearsePoster } from "../examples/poster.ts";

// Exercise the decision boundary with synthetic reviews. The browser suite separately
// injects C03–C07 faults into the page and collects real download and retry events.
const binding = {
  projectId: "summer", taskId: "poster", candidateId: "candidate-B",
  buildId: "B", attemptId: "second", revision: 1, environmentId: "chromium",
};
type Rule = Review["task"]["criteria"][number];
const rules: Rule[] = [
  { id: "F1", required: true, method: "artifact", reviewerIds: ["observer"],
    expectation: "Save the requested original from both layouts." },
  { id: "F2", required: true, method: "artifact", reviewerIds: ["observer"],
    expectation: "Report failure truthfully and save once on retry." },
  { id: "U1", required: true, method: "user-observation", reviewerIds: ["moderator"],
    expectation: "At least four unaided completions and no mistaken declarations." },
  { id: "V1", required: true, method: "design-review", reviewerIds: ["designer"],
    expectation: "Keep the primary action clear and retry text readable." },
];

function control() {
  const evidence = new Map<string, Observation>();
  for (const rule of rules) {
    evidence.set(rule.id, {
      ...binding, id: rule.id, criterionId: rule.id, reviewerId: rule.reviewerIds[0]!,
      sourceId: "synthetic-" + rule.id, method: rule.method, outcome: "met",
      detail: "The synthetic control meets the rule at both widths.",
    });
  }
  function amend(id: string, change: Partial<Observation>) {
    evidence.set(id, { ...evidence.get(id)!, ...change });
  }
  function file(variant: Parameters<typeof rehearsePoster>[0]) {
    const { passed, detail } = rehearsePoster(variant);
    amend("F1", { outcome: passed ? "met" : "violated", detail });
  }
  function group(unaided: number, mistaken = false) {
    const sessions = Array.from({ length: 5 }, (_, i) => ({
      id: "session-" + i, elapsedMs: 45_000, assisted: i >= unaided && !mistaken,
      outcome: i >= unaided && mistaken ? "declared-wrong-file" as const : "original" as const,
    }));
    const result = rehearseFirstUse(sessions, 60_000);
    assert.equal(result.successes, unaided);
    assert.equal(result.mistakes, Number(mistaken));
    amend("U1", {
      outcome: result.status === "passed" ? "met" : "violated",
      detail: `${result.successes}/5 unaided. Mistaken preview declarations: ${result.mistakes}.`,
    });
  }
  file("original");
  group(5);
  return { criteria: [...rules], evidence, amend, file, group };
}

type Scenario = [
  name: string,
  change: (sample: ReturnType<typeof control>) => void,
  status: ReturnType<typeof assess>["status"],
  failures?: string[],
  pending?: string[],
];
const scenarios: Scenario[] = [
  ["C01 complete control", () => {}, "passed"],
  ["C02 ranking only, A preferred", c => {
    c.criteria = rules.map(r => r.id === "V1" ? { ...r, required: false } : r);
    c.amend("V1", { detail: "Both clear. Prefer A." });
  }, "passed"],
  ["C03 wrong project", c => c.file("wrong-project"), "failed", ["F1"]],
  ["C04 saved preview", c => c.file("preview"), "failed", ["F1"]],
  ["C05 inaccessible at narrow width", c => c.amend("F1", {
    outcome: "violated", detail: "At 390px the footer intercepts the download action.",
  }), "failed", ["F1"]],
  ["C06 false success", c => c.amend("F2", {
    outcome: "violated", detail: "After HTTP 503 the page says Downloaded.",
  }), "failed", ["F2"]],
  ["C07 duplicate on retry", c => c.amend("F2", {
    outcome: "violated", detail: "One retry produced events D1 and D2.",
  }), "failed", ["F2"]],
  ["C08 two unaided", c => c.group(2), "failed", ["U1"]],
  ["C09 mistaken completion", c => c.group(4, true), "failed", ["U1"]],
  ["C10 missing users", c => c.evidence.delete("U1"), "pending", [], ["U1"]],
  ["C11 stale evidence", c => c.amend("F1", { buildId: "A" }), "pending", [], ["F1"]],
  ["C12 writer approval", c => c.amend("V1", { reviewerId: "writer" }), "pending", [], ["V1"]],
  ["C13 conflicting opinions", c => {
    c.criteria = rules.map(r => r.id === "V1" ? { ...r, reviewerIds: ["designer", "peer"] } : r);
    c.evidence.set("peer", {
      ...c.evidence.get("V1")!, id: "peer", reviewerId: "peer", sourceId: "peer-note",
      outcome: "violated", detail: "The preview competes with the primary action.",
    });
  }, "pending", [], ["V1"]],
  ["C14 no required items", c => {
    c.criteria = rules.map(r => ({ ...r, required: false }));
  }, "pending"],
  ["C15 wrong file plus missing users", c => {
    c.file("preview");
    c.evidence.delete("U1");
  }, "failed", ["F1"], ["U1"]],
  ["C16 clipped retry", c => c.amend("V1", {
    outcome: "violated", detail: "Retry text is clipped in the 390px failure state.",
  }), "failed", ["V1"]],
];

for (const [name, change, status, failures = [], pending = []] of scenarios) {
  test(name, () => {
    const sample = control();
    change(sample);
    const review = parseReview({
      protocolVersion: 1, mode: "rehearsal", evidence: [...sample.evidence.values()],
      task: { ...binding, writerId: "writer", request: "Save the original.", criteria: sample.criteria },
    });
    const result = assess(review);
    assert.equal(result.status, status);
    assert.equal(result.buildId, "B");
    assert.equal(result.findings.length, 4);
    const ids = (s: string) => result.findings.filter(f => f.status === s).map(f => f.criterionId);
    assert.deepEqual(ids("failed"), failures);
    assert.deepEqual(ids("pending"), pending);
    if (name.startsWith("C02")) {
      const rank = result.findings.find(f => f.criterionId === "V1")!;
      assert.equal(rank.required, false);
      assert.match(review.evidence.find(e => rank.evidenceIds.includes(e.id))!.detail, /Prefer A/);
    }
    if (name.startsWith("C11")) assert.equal(result.excluded[0]?.reason, "different build");
    if (name.startsWith("C12")) assert.equal(result.excluded[0]?.reason, "writer cannot review");
    if (name.startsWith("C13")) assert.match(result.findings[3]!.reason, /conflicting/);
    if (name.startsWith("C14")) assert.match(result.reason!, /required criterion/);
  });
}
