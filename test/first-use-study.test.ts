import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, assignment, design, observation, summary, type Study, type Ledger } from "../tools/study/first-use.ts";
import { sha } from "../tools/runtime/evidence.ts";

// In-memory rubric controls only. No consent or actual human evidence is recorded.
function control(mode: "participant" | "rehearsal" = "participant") {
  const s: Study = {
    protocol: { version: 1, mode, limitMs: 60000, prompt: "Save the full ledger.", entry: "index.html",
      writer: "one", moderator: "two", verifier: "three", designer: "four",
      positive: sha("positive"), counterexample: sha("negative"), calibration: sha("timed") },
    packets: ["opaque-x", "opaque-y"].map(id => ({ id, buildId: sha(id), head: sha(id + "head"),
      attempt: id, status: "passed", expectedFile: sha("actual") })),
    order: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1], designOrder: [1, 0],
  };
  const h: Ledger = { head: sha("root"), sessions: [], designs: [] };
  const submit = (form: unknown, saved: string | null = null) => apply(s, h, { form, saved, previous: h.head });
  const assign = () => submit(assignment(s, h, sha("seat-" + h.sessions.length),
    mode === "participant" ? "--consent" : "--simulate"));
  const response = () => ({ ...observation(s, h), proof: sha("witness" + h.sessions.length), assisted: false,
    firstAction: "target", wrongSelections: 0, stop: "declared", elapsedMs: 12000, verification: "correct" });
  const vote = (fail = false) => {
    const form = design(s, h);
    return { ...form, reviewedBlind: true, proof: sha("review" + h.designs.length),
      ...(h.designs.length && { preference: "second" }),
      findings: form.findings.map((item, i) => ({ ...item, accepted: !fail || i > 0, evidence: sha(item.dimension),
        observation: "The export action is distinct from the preview." })) };
  };
  return { s, h, submit, assign, response, vote };
}

test("first use binds anonymous assignments, consent, deadlines, external outcomes and evidence", () => {
  const { s, h, submit, assign, response } = control();
  assert.throws(() => assignment(s, h, "contact@example.com", "--consent"), /token/);
  assert.throws(() => assignment(s, h, sha("x"), "--simulate"), /consent/);
  assign();
  assert.throws(assign, /open/);
  const form = response();
  assert.throws(() => submit(form), /output file/);
  for (const extra of [{ binding: "old" }, { mode: "rehearsal" }, { packet: "opaque-y" }, { firstAction: "none" },
    { elapsedMs: 60001 }, { contact: "extra" }, { proof: "name" }, { elapsedMs: -1 }, { assisted: null }]) {
    assert.throws(() => submit({ ...form, ...extra }, sha("actual")));
  }
  submit(form, sha("preview"));
  assert.equal(h.sessions[0]?.observation?.mistake, true);
  assert.throws(() => assignment(s, h, sha("seat-0"), "--consent"), /fresh/);
  assign();
  assert.throws(() => submit(form, sha("actual")));
  submit({ ...response(), stop: "timeout", elapsedMs: 60000, verification: "not-declared" });
  assert.equal(h.sessions[1]?.observation?.success, false);
  assert.equal(summary(s, h).valid, 2);
  assert.equal(summary(s, h).original, undefined);
  assign();
  submit(response(), "oversized");
  assert.equal(h.sessions[2]?.observation?.mistake, true);
});

test("only predefined disruptions replace a slot, in order and with a finite ceiling", () => {
  const { s, h, response, assign, submit } = control();
  for (let i = 0; i < 12; ++i) {
    assign();
    const session = response();
    assert.equal(session.packet, "opaque-x");
    submit({ ...session, stop: i % 2 ? "recorder-failure" : "unsolicited-hint", verification: "not-declared" });
  }
  assert.throws(assign, /limit/);
  const result = summary(s, h);
  assert.equal(result.valid, 0);
  assert.equal(result.excluded, 12);
  assert.match(result.next, /limit/);
  assert.equal(result.decision, "pending");
});

test("first-use improvement requires failed original, four unaided successes, no false completions and independent design signoff", () => {
  for (const scenario of ["success", "rehearsal", "wrong", "missing", "both-good", "design", "crash"]) {
    const { s, h, submit, assign, response, vote } = control(scenario === "rehearsal" ? "rehearsal" : "participant");
    for (let slot = 0; slot < 10; ++slot) {
      assign();
      const r = response();
      if (scenario === "wrong" && slot === 1) submit(r, sha("preview"));
      else if (scenario === "missing" && slot === 1) submit({ ...r, verification: "absent" });
      else if (scenario === "crash" && slot === 1) submit({ ...r, verification: "not-declared", stop: "crash" });
      else if (slot === 3 || (scenario !== "both-good" && [0, 2].includes(slot))) {
        submit({ ...r, verification: "not-declared", stop: "abandoned" });
      } else submit(r, sha("actual"));
    }
    assert.throws(assign, /limit/);
    assert.throws(() => submit({ ...vote(), reviewedBlind: false }), /Unexpected/);
    assert.throws(() => submit({ ...vote(), findings: [] }), /six/);
    assert.equal(summary(s, h).revised, undefined);
    submit(vote(scenario === "design"));
    assert.equal(summary(s, h).completed, false);
    submit(vote());
    assert.throws(vote, /locked/);
    const result = summary(s, h);
    assert.equal(result.original?.valid, 5);
    assert.equal(result.revised?.valid, 5);
    assert.equal(result.preference, "second");
    assert.equal(result.revised?.mistakes, Number(["wrong", "missing"].includes(scenario)));
    assert.equal(result.releaseApproved, false);
    assert.equal(result.decision, scenario === "rehearsal" ? "pending" : scenario === "success" ? "passed" : "failed", scenario);
    if (scenario === "rehearsal") assert.equal(result.simulatedImprovement, true);
  }
});

test("help counts against unaided success even with independent confirmation on a non-file journey", () => {
  const { s, h, submit, assign, response } = control();
  s.packets[0]!.expectedFile = null;
  assign();
  submit({ ...response(), assisted: true });
  assert.equal(h.sessions[0]?.observation?.success, false);
  assert.equal(h.sessions[0]?.observation?.mistake, false);
  s.packets[1]!.status = "failed";
  assert.throws(assign, /preflights/);
  assert.equal(summary(s, h).decision, "failed");
});
