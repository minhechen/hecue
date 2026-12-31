import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Artifact, Receipt } from "@hecue/kernel";
import type { Plan } from "@hecue/contracts";
import { verifyProject } from "../project/observe.ts";
import { describe } from "./evidence.ts";

type Fields = Record<string, unknown>;
type Files = Map<string, Artifact>;

function object(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}

// Existing fixture archives predate the observer's request counters.
function blocked(record: Fields, managed: boolean) {
  if (!managed && !("blockedRequests" in record)) return 0;
  if (!count(record.blockedRequests)) throw new Error("Missing request count");
  return record.blockedRequests;
}

function settings(record: Fields, files: Files, prefix: string, id: string, managed: boolean) {
  const refused = id === "S2";
  const expected = refused ? "weekly" : "daily";
  const { reads, attempts, fresh } = record;
  const required = ["notice.png", "save.zip", "record.json"];
  if (fresh !== null) required.push("signin.png", "signin.zip");
  if ((id !== "S1" && !refused) || record.synthetic !== true || record.account !== "avery" ||
      record.expected !== expected || record.propagationMs !== 0 || !count(record.elapsedMs) ||
      !strings([record.before, record.selected, record.success, record.error, record.refreshed, record.stored, record.control]) ||
      (fresh !== null && typeof fresh !== "string") || !Array.isArray(attempts) ||
      !attempts.every(item => object(item) && typeof item.account === "string" && count(item.status) && "value" in item) ||
      files.size !== required.length || required.some(name => !files.has(prefix + "settings-" + id + "-" + name))) {
    throw new Error("Incomplete storage observation");
  }
  let observed = true;
  if (managed || reads !== undefined || record.blockedRequests !== undefined) {
    if (!object(reads) || !count(reads.initial) || !count(reads.refresh) || !count(reads.signin)) {
      throw new Error("Missing account read measurements");
    }
    observed = reads.initial > 0 && reads.refresh > 0 && (fresh === null || reads.signin > 0);
  }
  const notice = refused
    ? record.error === "Could not save changes. Try again." && record.success === ""
    : record.success === "Changes saved." && record.error === "";
  const write = attempts[0];
  const met = blocked(record, managed) === 0 && observed && record.before === "weekly" &&
    record.selected === "daily" && notice && attempts.length === 1 && write.account === "avery" &&
    write.status === (refused ? 503 : 200) && (write.value === "daily" || (refused && write.value === "weekly")) &&
    record.refreshed === expected && record.stored === expected && record.control === "weekly";
  // A missing sign-in alone cannot establish either a pass or a violation.
  if (met && fresh === null) throw new Error("Incomplete fresh account observation");
  return met && fresh === expected;
}

// Pin the known synthetic asset independently of the manifest in a received record.
const original = {
  projectId: "summer", assetId: "blue", name: "poster.svg", path: "/download/summer/blue/original",
  width: 1600, height: 2400, sha256: "487c9a894339c6c0b5716d23da2681c0f65a42dc970f302cd1b37a5b3fffdf80",
};

function poster(record: Fields, files: Files, directory: string, recovery: boolean, managed: boolean) {
  const { requests, saved, messages, problems } = record;
  if (!isDeepStrictEqual(record.manifest, original) || !strings(messages) || !strings(problems) ||
      !Array.isArray(requests) || !requests.every(r => object(r) && typeof r.path === "string" && count(r.status)) ||
      !Array.isArray(saved) || !files.has(directory + "trace.zip") || !files.has(directory + "result.png") ||
      (recovery && messages.length && !files.has(directory + "failure.png"))) {
    throw new Error("Incomplete download observation");
  }
  const downloads = [...files.keys()].filter(key => key.startsWith(directory + "saved-"));
  if (downloads.length !== saved.length) throw new Error("Unexpected saved file count");
  for (const [index, item] of saved.entries()) {
    const file = files.get(directory + "saved-" + (index + 1) + ".svg");
    if (!file || !object(item) || typeof item.name !== "string" || !count(item.width) || !count(item.height) ||
        item.sha256 !== file.sha256 || item.byteCount !== file.bytes) throw new Error("Saved file mismatch");
  }
  const first = saved[0];
  const statuses = recovery ? [503, 200] : [200];
  return blocked(record, managed) === 0 && problems.length === 0 && saved.length === 1 &&
    first.name === original.name && first.sha256 === original.sha256 &&
    first.width === original.width && first.height === original.height &&
    requests.length === statuses.length && requests.every((r, i) => r.status === statuses[i] && r.path === original.path) &&
    messages.length === statuses.length && (!recovery || (/failed/i.test(messages[0]!) && !/started|success/i.test(messages[0]!)));
}

// Validate every registered source before accepting its contribution to a verdict.
export function verifySources(root: string, receipt: Receipt, plan?: Plan) {
  if (receipt.review.mode === "project") {
    if (!plan?.project) throw new Error("Project evidence needs the recorded plan");
    return verifyProject(root, receipt, plan);
  }
  const { task, evidence } = receipt.review;
  const managed = task.writerId === "codex-writer" || receipt.writer === "codex";
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const observation of evidence) {
    const { criterionId, sourceId } = observation;
    if (ids.has(sourceId)) throw new Error("A source cannot stand in for another observation");
    ids.add(sourceId);
    const form = observation.method !== "artifact";
    const prefix = task.attemptId + (form ? "/reviews/" : "/evidence/");
    const files: Files = new Map();
    for (const item of receipt.artifacts.filter(file => file.sourceId === sourceId)) {
      if (paths.has(item.file) || !item.file.startsWith(prefix)) throw new Error("Ambiguous evidence path");
      const actual = describe(root, item.file);
      if (actual.sha256 !== item.sha256 || actual.bytes !== item.bytes) throw new Error("Evidence source changed");
      paths.add(item.file);
      files.set(item.file, item);
    }
    const records = [...files.keys()].filter(file => file.endsWith(".json"));
    const expected = form || task.projectId === "settings" ? 1 : 2;
    if (records.length !== expected) throw new Error("Incomplete evidence source for " + criterionId);
    const widths = new Set([390, 1440]);
    const results = records.map(file => {
      const record: unknown = JSON.parse(readFileSync(join(root, file), "utf8"));
      if (!object(record) || record.buildId !== task.buildId || record.criterionId !== criterionId) {
        throw new Error("Evidence source identifies a different build or criterion");
      }
      if (form) {
        if (files.size !== 1 || file !== prefix + sourceId + ".json" ||
            record.attemptId !== task.attemptId || record.taskId !== task.taskId ||
            record.projectId !== task.projectId || record.revision !== task.revision ||
            record.candidateId !== task.candidateId || record.environmentId !== task.environmentId ||
            record.method !== observation.method || record.reviewerId !== observation.reviewerId ||
            record.synthetic !== true) throw new Error("Review source mismatch");
        return;
      }
      if (observation.reviewerId !== "browser") throw new Error("Unexpected observer");
      if (task.projectId === "settings") return settings(record, files, prefix, criterionId, managed);
      const viewport = record.viewport;
      if (task.projectId !== "poster" || (criterionId !== "F1" && criterionId !== "F2") ||
          !object(viewport) || !count(viewport.width) || !widths.delete(viewport.width) ||
          viewport.height !== (viewport.width === 390 ? 844 : 900) || task.environmentId !== "chromium-" + record.browser ||
          !file.startsWith(prefix + "poster-" + criterionId + "-" + viewport.width + "-") ||
          !file.endsWith("/record.json")) throw new Error("Unmatched browser observation");
      return poster(record, files, file.slice(0, -"record.json".length), criterionId === "F2", managed);
    });
    if (!form && results.every(Boolean) !== (observation.outcome === "met")) {
      throw new Error("Evidence source disagrees with the recorded verdict for " + criterionId);
    }
  }
  if (receipt.artifacts.some(item => item.sourceId !== undefined && !ids.has(item.sourceId))) {
    throw new Error("Unassigned evidence source");
  }
}
