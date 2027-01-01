import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { blockedAction } from "../tools/runtime/schedule.ts";

test("only the same isolated click failure on two reviewed edits stops another change", t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-stall-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checks = [{ id: "price", kind: "web", actions: [{ action: "click" }, { action: "click" }] }];
  const plan = { recheck: "once", project: { checks } };
  const failure = { criterionId: "price", method: "artifact", outcome: "violated", sourceId: "price-reading" };
  const receipts = ["first", "second"].map(attemptId => {
    const folder = join(root, attemptId, "evidence");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "price.json"), JSON.stringify({ reading: { completed: 0, failure: "action" } }));
    return { patch: "change", review: { task: { attemptId }, evidence: [failure] },
      artifacts: [{ file: attemptId + "/evidence/price.json", sourceId: failure.sourceId }] };
  });
  // Isolate the schedule predicate. Production callers validate all artifacts first.
  const stops = () => blockedAction(root, { plan, receipts } as unknown as Parameters<typeof blockedAction>[1]);
  assert.equal(stops(), true);
  receipts[0]!.patch = "";
  assert.equal(stops(), false);
  receipts[0]!.patch = "change";
  receipts[1]!.review.evidence.push({ ...failure, criterionId: "other" });
  assert.equal(stops(), false);
  receipts[1]!.review.evidence.pop();
  for (const reading of [{ completed: 1, failure: "action" }, { completed: 0, failure: "action", errors: 1 },
    { completed: 0, failure: "assertion" }]) {
    writeFileSync(join(root, "second/evidence/price.json"), JSON.stringify({ reading }));
    assert.equal(stops(), false);
  }
});
