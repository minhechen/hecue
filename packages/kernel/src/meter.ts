export type Usage = Readonly<{ inputTokens: number; outputTokens: number; cachedInputTokens?: number }>;
export type Limit = Readonly<{
  maxCalls: number; includesPlanning?: true; judging?: true; maxTokens?: number; hardLimitMicros?: number;
}>;
export type Charge = Readonly<{
  attemptId: string;
  usage: Usage | null;
  status: "reserved" | "settled" | "unknown" | "void";
}>;

function count(value: number, minimum = 0): number {
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error("Invalid usage or limit");
  return value;
}

function checkId(id: string) {
  if (typeof id !== "string" || !id.trim()) throw new Error("Missing charge attempt ID");
}

// Input tokens already include cached input. A missing breakdown cannot be reported as zero.
export function totals(charges: readonly Charge[]) {
  const ids = new Set<string>();
  let reserved = 0, settled = 0, unknown = 0, voided = 0;
  let inputTokens = 0, outputTokens = 0, cachedInputTokens: number | null = 0;
  for (const { attemptId, status, usage } of charges) {
    checkId(attemptId);
    if (ids.has(attemptId)) throw new Error("Duplicate charge");
    ids.add(attemptId);
    if (status === "settled") {
      if (!usage || (usage.inputTokens === 0 && usage.outputTokens === 0)) {
        throw new Error("Settlement requires measured usage");
      }
      inputTokens = count(inputTokens + count(usage.inputTokens));
      outputTokens = count(outputTokens + count(usage.outputTokens));
      if (usage.cachedInputTokens === undefined) cachedInputTokens = null;
      else {
        const cached = count(usage.cachedInputTokens);
        if (cached > usage.inputTokens) throw new Error("Cached tokens exceed input tokens");
        if (cachedInputTokens !== null) cachedInputTokens += cached;
      }
      settled++;
    } else {
      if (usage !== null) throw new Error("Unexpected usage on an unmeasured call");
      if (status === "reserved") reserved++;
      else if (status === "unknown") unknown++;
      else if (status === "void") voided++;
      else throw new Error("Unknown charge status");
    }
  }
  const calls = reserved + settled + unknown;
  const usageComplete = reserved + unknown === 0;
  return Object.freeze({
    calls, reserved, settled, unknown, voided, usageComplete,
    inputTokens, outputTokens, cachedInputTokens, totalTokens: count(inputTokens + outputTokens),
    costMicros: calls === 0 ? 0 : null,
  });
}

function snapshot(charges: readonly Charge[]): Charge[] {
  const result = charges.map(({ attemptId, status, usage }) => Object.freeze({
    attemptId, status, usage: usage === null ? null : Object.freeze({ ...usage }),
  }));
  Object.freeze(result);
  return result;
}

// Persist this reservation before dispatch. A token threshold is checked between calls.
export function reserve(charges: readonly Charge[], attemptId: string, limit: Limit): Charge[] {
  checkId(attemptId);
  if ("hardLimitMicros" in limit) throw new Error("A hard spending limit cannot be enforced");
  if (limit.judging === true) {
    if (limit.includesPlanning !== true || count(limit.maxCalls, 4) > 8) throw new Error("Invalid judgment call limit");
  } else if (count(limit.maxCalls, limit.includesPlanning === true ? 3 : 1) > (limit.includesPlanning === true ? 5 : 3)) {
    throw new Error("Invalid call limit");
  }
  const known = totals(charges);
  if (charges.some(c => c.attemptId === attemptId)) throw new Error("Duplicate charge");
  if (!known.usageComplete) throw new Error("Reconcile unresolved usage before dispatch");
  if (known.calls >= limit.maxCalls) throw new Error("Call limit reached");
  if (limit.maxTokens !== undefined && known.totalTokens >= count(limit.maxTokens, 1)) {
    throw new Error("Token threshold reached");
  }
  return snapshot([...charges, { attemptId, status: "reserved", usage: null }]);
}

// Void only a reservation for which the supervisor can prove no dispatch occurred.
// An interrupted call stays charged until a measured receipt resolves the uncertainty.
export function settle(charges: readonly Charge[], attemptId: string, usage: Usage | null,
                       status: Exclude<Charge["status"], "reserved">): Charge[] {
  totals(charges);
  if (status !== "settled" && status !== "void" && status !== "unknown") {
    throw new Error("Invalid settlement status");
  }
  const current = charges.find(c => c.attemptId === attemptId);
  if (!current || (current.status !== "reserved" && !(current.status === "unknown" && status === "settled"))) {
    throw new Error("No matching open reservation");
  }
  const updated = charges.map(c => c === current ? { attemptId, usage, status } : c);
  totals(updated);
  return snapshot(updated);
}
