import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseReview } from "@hecue/contracts";
import type { Receipt } from "@hecue/kernel";
import { describe, sha } from "../tools/runtime/evidence.ts";
import { verifySources } from "../tools/runtime/sources.ts";

function sample(t: TestContext, criterionId: string, legacy = false) {
  const root = mkdtempSync(join(tmpdir(), "hecue-sources-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = {
    projectId: criterionId.startsWith("S") ? "settings" : "poster", taskId: "task", revision: 1,
    candidateId: "attempt", buildId: "build", attemptId: "attempt", environmentId: "chromium-149.0.7827.55",
  };
  const sourceId = "attempt." + criterionId;
  const artifacts = new Map<string, Receipt["artifacts"][number]>();
  function file(name: string, data = "synthetic") {
    const key = "attempt/evidence/" + name;
    mkdirSync(dirname(join(root, key)), { recursive: true });
    writeFileSync(join(root, key), data);
    artifacts.set(name, describe(root, key, sourceId));
  }
  function check(outcome: "met" | "violated" = "met") {
    const review = parseReview({
      mode: "rehearsal", protocolVersion: 1,
      task: { ...binding, request: "Measure the result.", writerId: legacy ? "fixture-writer" : "codex-writer",
        criteria: [{ id: criterionId, required: true, method: "artifact", reviewerIds: ["browser"], expectation: "Verify the source." }] },
      evidence: [{ ...binding, id: sourceId, sourceId, criterionId, method: "artifact",
        reviewerId: "browser", outcome, detail: "Recorded." }],
    });
    verifySources(root, { review, elapsedMs: 1, artifacts: [...artifacts.values()], patch: null,
      writer: "none", manifest: "manifest" });
  }
  return { file, check, artifacts };
}

function settings(t: TestContext, id = "S1", legacy = false) {
  const fixture = sample(t, id, legacy);
  const refused = id === "S2";
  const expected = refused ? "weekly" : "daily";
  const prefix = "settings-" + id + "-";
  const data = {
    buildId: "build", criterionId: id, synthetic: true, account: "avery", expected, propagationMs: 0,
    before: "weekly", selected: "daily", elapsedMs: 12, refreshed: expected, fresh: expected,
    stored: expected, control: "weekly", attempts: [{ account: "avery", value: "daily", status: refused ? 503 : 200 }],
    success: refused ? "" : "Changes saved.", error: refused ? "Could not save changes. Try again." : "",
    ...(!legacy && { reads: { initial: 1, refresh: 1, signin: 1 }, blockedRequests: 0 }),
  };
  for (const name of ["notice.png", "save.zip", "signin.png", "signin.zip"]) fixture.file(prefix + name);
  const write = (record: unknown) => fixture.file(prefix + "record.json", JSON.stringify(record));
  write(data);
  return { ...fixture, write, data };
}

test("a managed settings source needs actual reads, writes and persisted state on the assigned account", t => {
  const { check, write, data } = settings(t);
  check();
  assert.throws(() => check("violated"));
  write({ buildId: "build", criterionId: "S1", synthetic: true });
  assert.throws(() => check());
  for (const change of [
    { reads: undefined }, { reads: { initial: 1, refresh: 1, signin: 0 } }, { blockedRequests: 1 },
    { attempts: [] }, { attempts: [{ account: "avery", value: "weekly", status: 200 }] },
    { attempts: [...data.attempts, ...data.attempts] }, { control: "daily" }, { fresh: null },
    { stored: "weekly" }, { refreshed: "weekly" }, { success: "" },
  ]) {
    write({ ...data, ...change });
    assert.throws(() => check());
  }
  write({ ...data, refreshed: "weekly", fresh: "weekly", stored: "weekly",
    attempts: [{ account: "avery", value: "weekly", status: 200 }] });
  check("violated");
});

test("legacy records remain readable and a refused save cannot claim success", t => {
  settings(t, "S1", true).check();
  const { check, write, data } = settings(t, "S2", true);
  check();
  write({ ...data, attempts: [{ account: "avery", value: "weekly", status: 503 }] });
  check();
  write({ ...data, error: "", success: "Changes saved." });
  assert.throws(() => check());
  check("violated");
});

test("a poster source must bind its saved bytes to each viewport and the approved original", t => {
  const { file, artifacts, check } = sample(t, "F1");
  const bytes = "sample-preview";
  const expected = {
    projectId: "summer", assetId: "blue", name: "poster.svg", path: "/download/summer/blue/original",
    width: 1600, height: 2400, sha256: "487c9a894339c6c0b5716d23da2681c0f65a42dc970f302cd1b37a5b3fffdf80",
  };
  const record = {
    buildId: "build", criterionId: "F1", browser: "149.0.7827.55", manifest: expected, blockedRequests: 0,
    requests: [{ path: expected.path, status: 200 }], messages: ["Download started."],
    saved: [{ name: "poster.svg", width: 320, height: 480, sha256: sha(bytes), byteCount: bytes.length }],
    problems: ["Wrong image."],
  };
  for (const width of [390, 1440]) {
    const dir = "poster-F1-" + width + "-fixture/";
    file(dir + "record.json", JSON.stringify({ ...record, viewport: { width, height: width === 390 ? 844 : 900 } }));
    file(dir + "saved-1.svg", bytes);
    file(dir + "trace.zip");
    file(dir + "result.png");
  }
  check("violated");
  assert.throws(() => check());
  const narrow = "poster-F1-390-fixture/";
  file(narrow + "saved-1.svg", "different bytes");
  assert.throws(() => check("violated"));
  artifacts.delete(narrow + "saved-1.svg");
  assert.throws(() => check("violated"));
  file(narrow + "saved-1.svg", bytes);
  file(narrow + "record.json", JSON.stringify({
    ...record, viewport: { width: 390, height: 844 }, manifest: { ...expected, sha256: sha(bytes) },
  }));
  assert.throws(() => check("violated"));
});
