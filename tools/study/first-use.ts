// A separate study cannot alter a task decision. The arithmetic is shared by
// rehearsals and externally attested sessions, but only the latter can count.
import { isDeepStrictEqual } from "node:util";
import { sha } from "../runtime/evidence.ts";

export function requireStudy(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function object(value: unknown): asserts value is Record<string, unknown> {
  requireStudy(value && typeof value === "object" && !Array.isArray(value), "Expected a study record");
}

export function exact(value: unknown, expected: unknown) {
  requireStudy(isDeepStrictEqual(value, expected), "Unexpected, stale or inconsistent study fields");
}

function choice<const T extends string>(value: unknown, choices: readonly T[]): T {
  const match = choices.find(c => c === value);
  requireStudy(match, "Choose one of " + choices.join(", "));
  return match;
}

export const narrow = { width: 390, height: 844 };
export const widths = [narrow, { width: 1440, height: 900 }];
export const dimensions = ["hierarchy", "clarity", "layout"];
export type Packet = {
  id: string; buildId: string; head: string; attempt: string;
  status: "failed" | "pending" | "passed"; expectedFile: string | null;
};
export type Protocol = {
  version: 1; mode: "rehearsal" | "participant"; prompt: string; entry: string; limitMs: number;
  writer: string; moderator: string; verifier: string; designer: string;
  calibration: string | null; positive: string | null; counterexample: string | null;
};
export type Study = {
  protocol: Protocol; packets: Packet[]; order: number[]; designOrder: number[];
};
type Session = {
  packet: string; token: string; observation?: {
    excluded: boolean; success: boolean; mistake: boolean; proof: string;
  };
};
type Design = { packet: string; accepted: boolean; preference: string | null; proof: string };
export type Ledger = {
  head: string; sessions: Session[]; designs: Design[];
};
export type Event = { previous: string; form: unknown; saved: string | null };

function cohort(s: Study, history: Ledger, i: number) {
  const packet = s.packets[i]!;
  const assignments = history.sessions.filter(r => r.packet === packet.id);
  const scored = assignments.flatMap(a => a.observation && !a.observation.excluded ? [a.observation] : []);
  const successes = scored.filter(r => r.success).length;
  const mistakes = scored.filter(r => r.mistake).length;
  const u1 = mistakes || scored.length - successes > 1 ? "failed" : scored.length < 5 ? "pending" : "passed";
  const design = history.designs.find(d => d.packet === packet.id);
  return { packet: packet.id, assigned: assignments.length, valid: scored.length, successes, mistakes,
    excluded: assignments.filter(a => a.observation?.excluded).length, u1,
    v1: !design ? "pending" : design.accepted ? "passed" : "failed" };
}

export function summary(s: Study, history: Ledger) {
  const a = cohort(s, history, 0), b = cohort(s, history, 1);
  const completed = a.valid === 5 && b.valid === 5 && history.designs.length === 2;
  const preflight = s.packets.some(p => p.status === "failed") ? "failed"
    : s.packets.every(p => p.status === "passed") ? "passed" : "pending";
  const limited = !completed && history.sessions.length === 12 && !!history.sessions.at(-1)?.observation &&
    (a.valid < 5 || b.valid < 5);
  const improved = completed && a.u1 === "failed" && b.u1 === "passed" && b.v1 === "passed" &&
    b.successes >= a.successes && b.mistakes <= a.mistakes && (b.successes > a.successes || b.mistakes < a.mistakes);
  // Even a provisional arm-specific failure would disclose the assignment.
  // Keep the comparison sealed until both independent reviews are recorded.
  const decision = preflight === "failed" ? "failed" :
    s.protocol.mode !== "participant" || preflight !== "passed" || !completed ? "pending" : improved ? "passed" : "failed";
  const next = preflight !== "passed" ? "Resolve preflight on new builds before recruitment."
    : completed ? "Lock the record and verify consent, independence and evidence externally."
    : limited ? "Replacement limit reached. Preserve this incomplete study."
    : history.sessions.at(-1) && !history.sessions.at(-1)?.observation ? "Record the open assignment."
    : a.valid + b.valid < 10 ? "Assign a fresh newcomer." : "Complete the independent design reviews.";
  return { mode: s.protocol.mode, preflight, decision, completed, next, head: history.head,
    interpretation: s.protocol.mode === "participant" ? "Based on operator attestations. Independent audit required."
      : "Rehearsal only. No participant evidence.",
    modelCalls: 0, releaseApproved: false, valid: a.valid + b.valid, excluded: a.excluded + b.excluded,
    assigned: history.sessions.length, designReviews: history.designs.length,
    ...(completed && { original: a, revised: b, preference: history.designs[1]!.preference,
      reviewOrder: history.designs.map(d => d.packet), buildIds: s.packets.map(p => p.buildId),
      ...(s.protocol.mode === "rehearsal" && { simulatedImprovement: improved }) }) };
}

function ready(s: Study) {
  requireStudy(s.packets.every(p => p.status === "passed"), "Both automated preflights must pass");
}

export function assignment(s: Study, h: Ledger, token: string, permission: string) {
  ready(s);
  requireStudy(permission === (s.protocol.mode === "participant" ? "--consent" : "--simulate"),
    "Confirm consent and newcomer eligibility for participants. Simulate only in a rehearsal.");
  requireStudy(digest(token) && !h.sessions.some(r => r.token === token), "Supply a fresh anonymous token digest");
  requireStudy(!h.sessions.length || h.sessions.at(-1)?.observation, "Record the open assignment first");
  const valid = h.sessions.filter(r => !r.observation?.excluded).length;
  requireStudy(valid < 10 && h.sessions.length < 12, "Study assignment limit reached");
  // The next valid slot stays on its original arm after a predefined exclusion.
  const packet = s.packets[s.order[valid]!]!;
  return { kind: "assignment", mode: s.protocol.mode, token, permission, packet: packet.id, slot: h.sessions.length + 1 };
}

export function observation(s: Study, h: Ledger) {
  const last = h.sessions.at(-1);
  requireStudy(last && !last.observation, "No open assignment");
  const { prompt, entry, limitMs, moderator, verifier, mode } = s.protocol;
  const p = s.packets.find(row => row.id === last.packet)!;
  return { kind: "session", mode, binding: h.head, packet: p.id, slot: h.sessions.length,
    prompt, entry, limitMs, moderator, verifier, viewport: narrow, fileRequired: !!p.expectedFile,
    firstAction: null, wrongSelections: null, elapsedMs: null, assisted: null, stop: null,
    verification: null, proof: null };
}

export function design(s: Study, h: Ledger) {
  ready(s);
  const index = h.designs.length;
  requireStudy(index < 2, "Both reviews are locked");
  const packet = s.packets[s.designOrder[index]!]!;
  const { prompt, positive, counterexample, designer, mode } = s.protocol;
  return { kind: "design", mode, binding: h.head, packet: packet.id, prompt, designer, positive, counterexample,
    proof: null, reviewedBlind: false, ...(index === 1 && { preference: null }),
    findings: widths.flatMap(viewport => dimensions.map(dimension =>
      ({ ...viewport, dimension, accepted: null, observation: null, evidence: null }))) };
}

function checkProof(h: Ledger, proof: unknown): asserts proof is string {
  requireStudy(digest(proof) && !h.sessions.some(row => row.observation?.proof === proof) &&
    !h.designs.some(row => row.proof === proof), "Supply the digest of a distinct independent observation");
}

function score(s: Study, h: Ledger, record: Record<string, unknown>, saved: string | null) {
  const expected = observation(s, h);
  const { assisted, elapsedMs, wrongSelections, proof } = record;
  const firstAction = choice(record.firstAction, ["target", "other", "none"]);
  const stop = choice(record.stop, ["declared", "timeout", "crash", "abandoned", "recorder-failure", "unsolicited-hint"]);
  const verification = choice(record.verification, ["correct", "wrong", "absent", "not-declared"]);
  requireStudy(typeof assisted === "boolean" && typeof elapsedMs === "number" && Number.isSafeInteger(elapsedMs) &&
    elapsedMs >= 0 && elapsedMs <= expected.limitMs && (stop !== "timeout" || elapsedMs === expected.limitMs) &&
    typeof wrongSelections === "number" && Number.isSafeInteger(wrongSelections) &&
    wrongSelections >= Number(firstAction === "other") && (firstAction !== "none" || wrongSelections === 0),
    "Invalid observation time or action");
  requireStudy((stop === "declared") === (verification !== "not-declared") &&
    (verification !== "correct" || (firstAction !== "none" && elapsedMs > 0)), "Verify each declared result");
  checkProof(h, proof);
  exact(record, { ...expected, assisted, elapsedMs, wrongSelections, proof, firstAction, stop, verification });
  const packet = s.packets.find(p => p.id === expected.packet)!;
  const expectsFile = !!packet.expectedFile && (verification === "correct" || verification === "wrong");
  requireStudy(expectsFile ? digest(saved) || saved === "oversized" : saved === null,
    "Supply only the independently selected output file");
  const correct = verification === "correct" && (!expectsFile || saved === packet.expectedFile);
  return { excluded: stop === "recorder-failure" || stop === "unsolicited-hint",
    success: correct && !assisted, mistake: stop === "declared" && !correct, proof };
}

function judge(s: Study, h: Ledger, record: Record<string, unknown>) {
  const expected = design(s, h);
  const { proof, findings } = record;
  checkProof(h, proof);
  requireStudy(Array.isArray(findings) && findings.length === expected.findings.length, "Review all six dimensions");
  const preference = h.designs.length ? choice(record.preference, ["first", "second", "tie", "neither", "unable"]) : null;
  const answers = expected.findings.map((item, i) => {
    const row: unknown = findings[i];
    object(row);
    const { accepted, observation, evidence } = row;
    requireStudy(typeof accepted === "boolean" && typeof observation === "string" &&
      observation.trim().length >= 8 && observation.length <= 320 && !/[\p{Cc}\p{Cf}]/u.test(observation) &&
      digest(evidence), "Cite independent evidence and a concrete redacted observation for each dimension");
    return { ...item, accepted, observation, evidence };
  });
  exact(record, { ...expected, reviewedBlind: true, findings: answers, proof, ...(preference && { preference }) });
  return { packet: expected.packet, accepted: answers.every(row => row.accepted), preference, proof };
}

// Every read replays the same validation. Form submissions cannot supply scores,
// a participant identity, a different assignment or a replacement study arm.
export function apply(s: Study, h: Ledger, event: Event) {
  const { form, saved } = event;
  object(form);
  exact(event, { previous: h.head, form, saved });
  if (form.kind === "assignment") {
    requireStudy(saved === null && typeof form.token === "string" && typeof form.permission === "string", "Bad assignment");
    const expected = assignment(s, h, form.token, form.permission);
    exact(form, expected);
    h.sessions.push({ token: form.token, packet: expected.packet });
  } else if (form.kind === "design") {
    requireStudy(saved === null && !!h.sessions.at(-1)?.observation &&
      h.sessions.filter(row => !row.observation?.excluded).length === 10, "Complete ten sessions first");
    h.designs.push(judge(s, h, form));
  } else {
    const result = score(s, h, form, saved);
    h.sessions.at(-1)!.observation = result;
  }
  h.head = sha(JSON.stringify(event));
}
