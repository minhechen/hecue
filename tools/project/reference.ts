import { isDeepStrictEqual } from "node:util";
import { parseModuleJson, type ModuleCheck } from "@hecue/contracts";
import { observeModule } from "./node.ts";

// A reference is always the same export on the pinned original tree. Only its
// arguments may differ. No implementation or executable oracle comes from the planner.
export async function measureReference(check: ModuleCheck, original: string | undefined,
                                       inputDigest: string, signal: AbortSignal) {
  if (check.referenceArguments === undefined) return;
  if (!original) throw new Error("Missing original module source");
  const probe = { ...check, arguments: check.referenceArguments };
  const sample = async () => {
    const reading = await observeModule(probe, original, signal, inputDigest);
    if (!("result" in reading)) throw new Error("Original module reference unavailable");
    return reading.result;
  };
  return { inputDigest, result: await sample(), repeat: await sample() };
}

export function resolveReference(check: ModuleCheck, reference: unknown, inputDigest: string): ModuleCheck {
  const { referenceArguments, ...literal } = check;
  if (referenceArguments === undefined) {
    if (reference !== undefined) throw new Error("Unexpected module reference");
    return check;
  }
  const value = reference as Awaited<ReturnType<typeof measureReference>>;
  if (check.result !== "" || typeof value?.result !== "string" || value.result.length > 16384 ||
      !isDeepStrictEqual(reference, { inputDigest, result: value.result, repeat: value.result })) {
    throw new Error("Unstable or unbound original module reference");
  }
  parseModuleJson(value.result);
  return { ...literal, result: value.result };
}
