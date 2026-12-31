import { isDeepStrictEqual } from "node:util";
import { parseReview } from "@hecue/contracts";
import { assess } from "@hecue/kernel";

type HostSample = {
  version: string;
  isolation: boolean;
  cancellation: boolean;
  usage: { inputTokens: number; outputTokens: number } | null;
  packet: unknown;
};

// Replay recorded responses only. Capability declarations cannot establish production support.
export function compareHostSample(reference: unknown, sample: HostSample, expectedVersion: string) {
  const baseline = parseReview(reference);
  const received = parseReview(sample.packet);
  const decision = assess(received);
  const gaps: string[] = [];
  if (!expectedVersion || sample.version !== expectedVersion) gaps.push("version");
  if (sample.isolation !== true) gaps.push("isolation");
  if (sample.cancellation !== true) gaps.push("cancellation");
  if (!sample.usage || ![sample.usage.inputTokens, sample.usage.outputTokens]
    .every(n => Number.isSafeInteger(n) && n >= 0) ||
      !Number.isSafeInteger(sample.usage.inputTokens + sample.usage.outputTokens) ||
      sample.usage.inputTokens + sample.usage.outputTokens === 0) gaps.push("usage");
  if (!isDeepStrictEqual(received, baseline)) gaps.push("evidence");
  if (!isDeepStrictEqual(decision, assess(baseline))) gaps.push("decision");
  return { decision, gaps, productionSupport: false as const };
}
