import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { assess, type Artifact, type Receipt } from "@hecue/kernel";
import { manifest } from "../host/workspace.ts";
import { parseReview } from "@hecue/contracts";

export const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

export function describe(root: string, file: string, sourceId?: string): Artifact {
  if (isAbsolute(file) || file.split(/[\\/]/).some(part => !part || part === "." || part === "..")) {
    throw new Error("Evidence must be local to the task");
  }
  const full = join(root, file);
  const info = lstatSync(full);
  if (!info.isFile() || info.nlink !== 1 || relative(realpathSync(root), realpathSync(full)).split(sep).join("/") !== file) {
    throw new Error("Expected an independent evidence file");
  }
  if (!info.size) throw new Error("Empty evidence file");
  return { file, sha256: sha(readFileSync(full)), bytes: info.size, ...(sourceId && { sourceId }) };
}

export function checkReceipt(root: string, receipt: Receipt, inputDigest?: string) {
  const missing = receipt.artifacts.filter(artifact => {
    try {
      return describe(root, artifact.file).sha256 !== artifact.sha256;
    } catch {
      return true;
    }
  });
  const drift: string[] = [];
  if (inputDigest) {
    const task = receipt.review.task;
    const build = task.attemptId + "/build";
    try {
      if (manifest(join(root, "input")) !== inputDigest) drift.push("input");
    } catch { drift.push("input"); }
    try {
      if (manifest(join(root, build)) !== receipt.manifest ||
          (receipt.review.mode === "project" ? receipt.manifest : describe(root, build + "/index.html").sha256) !== task.buildId) drift.push(build);
    } catch { drift.push(build); }
  }
  const unavailable = new Set(missing.map(item => item.sourceId));
  const sources = new Set(receipt.artifacts.map(item => item.sourceId));
  const evidence = receipt.review.evidence.filter(item =>
    !drift.length && sources.has(item.sourceId) && !unavailable.has(item.sourceId) && !unavailable.has(undefined));
  const current = assess(parseReview({ ...receipt.review, evidence }));
  return { ...current, historicalStatus: assess(receipt.review).status, missing: [...missing.map(item => item.file), ...drift] };
}
