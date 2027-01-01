import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserContext, Download } from "playwright";
import type { WebCheck } from "@hecue/contracts";
import { sha } from "../runtime/evidence.ts";

type Expected = NonNullable<WebCheck["download"]>;
type Digest = { bytes: number; sha256: string };
export type DownloadReading = {
  count: number;
  file: (Digest & { name: string }) | null;
  source: Digest | null;
  requests: number;
  beforeRetry: number;
  early: boolean;
};

const limit = 4 * 1024 * 1024;
const digest = (data: Buffer): Digest => ({ bytes: data.length, sha256: sha(data) });

function valid(value: Digest, file: boolean) {
  return value && Object.keys(value).sort().join() === (file ? "bytes,name,sha256" : "bytes,sha256") &&
    Number.isSafeInteger(value.bytes) && (value.bytes > 0 || (file && value.bytes === 0 && value.sha256 === sha(""))) &&
    value.bytes <= limit &&
    typeof value.sha256 === "string" && /^[0-9a-f]{64}$/.test(value.sha256);
}

export function judgeDownload(rule: Expected, reading: DownloadReading | undefined) {
  const source = "source" in rule;
  const retry = source && rule.failFirst;
  if (!reading || Object.keys(reading).sort().join() !== "beforeRetry,count,early,file,requests,source" ||
      typeof reading.early !== "boolean" || !Number.isSafeInteger(reading.count) || reading.count < 0 ||
      !Number.isSafeInteger(reading.requests) || reading.requests < 0 ||
      !Number.isSafeInteger(reading.beforeRetry) || reading.beforeRetry < 0 || reading.beforeRetry > reading.requests ||
      (!retry && reading.beforeRetry !== 0) ||
      (source ? !reading.source || !valid(reading.source, false) : reading.source !== null || reading.requests !== 0) ||
      (reading.file !== null && (!reading.count || !valid(reading.file, true) ||
        typeof reading.file.name !== "string" || reading.file.name.length > 512 || /[\\/\p{Cc}\p{Cf}]/u.test(reading.file.name)))) {
    throw new Error("Invalid download reading");
  }
  const expected = "content" in rule ? digest(Buffer.from(rule.content)) : source ? reading.source! : rule;
  const { file, count, early, requests, beforeRetry } = reading;
  return !early && count === 1 && file !== null && file.name === rule.name && file.bytes === expected.bytes &&
    file.sha256 === expected.sha256 && (!source || (retry ? requests === 2 && beforeRetry === 1 : requests === 1));
}

// Chromium stores downloads in a private directory under generated names.
// Never use a suggested filename as a path, or expose the payload to an agent.
export function captureDownloads(context: BrowserContext, check: WebCheck, source: Buffer | undefined) {
  const rule = check.download!;
  const retry = "source" in rule && rule.failFirst;
  const result: DownloadReading = { count: 0, file: null, source: source ? digest(source) : null,
    requests: 0, beforeRetry: 0, early: false };
  const controls = check.actions.flatMap((a, i) => a.action === "click" || a.action === "clickButton" ||
    ((a.action === "press" || a.action === "pressButton") && (a.key === "Enter" || a.key === "Space")) ? [i] : []);
  let started = false;
  let activated = false;
  let acknowledged = false;
  let expectedError = false;
  let first: Download | undefined;
  const received = Promise.withResolvers<void>();
  context.on("page", page => page.on("download", item => {
    result.count++;
    if (!activated) result.early = true;
    if (first) {
      void item.cancel().catch(() => {});
    } else {
      first = item;
      received.resolve();
    }
  }));
  return {
    begin(step: number) {
      if (retry && step === controls.at(-2)) started = true;
      if (step === controls.at(-1)) {
        started = activated = true;
        if (retry) {
          result.beforeRetry = result.requests;
          if (!acknowledged) result.early = true;
        }
      }
    },
    feedback() {
      if (retry && started && !activated && result.requests === 1 && !result.count) acknowledged = true;
    },
    refuse() {
      if (!started) result.early = true;
      if (++result.requests === 1 && retry) {
        expectedError = true;
        return true;
      }
      return false;
    },
    expectedConsoleError(message: string) {
      if (!expectedError || !/^Failed to load resource: the server responded with a status of 503\b/.test(message)) return false;
      expectedError = false;
      return true;
    },
    async finish(signal: AbortSignal, destination?: string) {
      // Bound the observation window for absent, slow and duplicate saves.
      if (!first) await Promise.race([received.promise, delay(1200, undefined, { signal, ref: false })]);
      if (first) {
        const item = first;
        const path = await Promise.race([item.path().catch(() => null), delay(2000, null, { signal, ref: false })]);
        if (!path) await item.cancel();
        const name = item.suggestedFilename();
        if (path && name.length <= 512 && !/[\\/\p{Cc}\p{Cf}]/u.test(name)) {
          const stat = lstatSync(path);
          if (stat.isFile() && stat.size <= limit) {
            const data = readFileSync(path);
            if (data.length !== stat.size) throw new Error("Download changed during measurement");
            result.file = { name, ...digest(data) };
            if (destination && data.length) writeFileSync(destination, data, { flag: "wx", mode: 0o600 });
          }
        }
        await delay(350, undefined, { signal });
      }
      signal.throwIfAborted();
      return { ...result };
    },
  };
}
