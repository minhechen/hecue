// Synthetic timing records exercise the proposed rubric. They never supply user evidence.
type Session = {
  id: string;
  elapsedMs: number;
  assisted: boolean;
  outcome: "original" | "declared-wrong-file" | "declared-no-file" | "abandoned" | "timeout";
};

export function rehearseFirstUse(sessions: readonly Session[], limitMs: number) {
  if (!Number.isSafeInteger(limitMs) || limitMs <= 0) throw new RangeError("Invalid time limit");
  if (sessions.length > 5 || new Set(sessions.map(s => s.id)).size !== sessions.length) {
    throw new RangeError("Provide at most five distinct sessions");
  }

  let successes = 0;
  let mistakes = 0;
  for (const session of sessions) {
    if (!Number.isSafeInteger(session.elapsedMs) || session.elapsedMs < 0) {
      throw new RangeError("Invalid elapsed time");
    }
    if (session.outcome === "declared-wrong-file" || session.outcome === "declared-no-file") {
      mistakes++;
    }
    if (session.outcome === "original" && !session.assisted && session.elapsedMs <= limitMs) {
      successes++;
    }
  }

  const remaining = 5 - sessions.length;
  if (mistakes) return { successes, mistakes, remaining, status: "failed" } as const;
  if (remaining) return { successes, mistakes, remaining, status: "pending" } as const;
  return { successes, mistakes, remaining, status: successes >= 4 ? "passed" : "failed" } as const;
}
