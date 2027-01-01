import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parsePlan, type ModuleCheck, type NodeCheck, type ServiceCheck, type WebCheck } from "@hecue/contracts";
import { transition } from "@hecue/kernel";
import { counterexamples } from "../tools/project/counterexamples.ts";
import { refinePlan } from "../tools/project/design.ts";
import { experienceAdvice } from "../tools/project/experience.ts";
import { projectPayload, projectPlan } from "../tools/project/plan.ts";
import { isConclusive, measureQuality, qualitySummary, reviewCheck, reviewGates } from "../tools/project/quality.ts";

const cli: NodeCheck = { id: "name", kind: "node", entry: "tool.js", expectation: "Print the normalized name.",
  args: ["  Ada"], stdout: "Ada", stderr: "", stdin: "", exitCode: 0 };
const spec = { projectId: "titles", request: "Trim CLI titles.", files: [cli.entry], share: [cli.entry],
  writable: [cli.entry], checks: [cli] };
const digest = "b".repeat(64);
const strict = projectPlan("titles", digest, spec, undefined, undefined, undefined, "strict-v1");
const empty = { findings: [], steps: [], screenshotStep: null };
const normal = { stdout: "Ada", stderr: "", exitCode: 0 };
function record(reading: unknown) {
  return { ...empty, repeat: normal, trials: [{ kind: "omit-args", reading }, { kind: "shorten-argument", reading }] };
}

test("a repeat, a changed reading and a crash have different meanings", () => {
  const constant = reviewCheck(cli, true, record(normal));
  assert.equal(constant.sensitivity, "weak");
  const sensitive = reviewCheck(cli, true, record({ ...normal, stdout: "" }));
  assert.equal(sensitive.sensitivity, "sensitive");
  const crash = reviewCheck(cli, true, record({ ...normal, exitCode: 1, stderr: "error" }));
  assert.equal(crash.sensitivity, "inconclusive");
  const unstable = reviewCheck(cli, true, { ...empty, repeat: { ...normal, stdout: "else" }, trials: [] });
  assert.equal(unstable.sensitivity, "unstable");
  const unprobed = reviewCheck({ ...cli, args: [] }, true, { ...empty, repeat: normal, trials: [] });
  assert.equal(unprobed.sensitivity, "unprobed");
  for (const c of [constant, crash, unstable, unprobed]) {
    assert.deepEqual(qualitySummary(strict, [c]).needsReview, [cli.id]);
    assert.equal(reviewGates(strict, [c])[0]?.outcome, "violated");
  }
  assert.equal(reviewGates(strict, [sensitive])[0]?.outcome, "met");
  assert.deepEqual(reviewGates(strict, [reviewCheck(cli, false, undefined)]), []);
  assert.throws(() => reviewCheck(cli, true, { ...record(normal), trials: [] }));
  assert.throws(() => reviewCheck(cli, true, { ...record(normal), screenshotStep: 0 }));
  assert.throws(() => reviewCheck(cli, true, { ...record(normal), trials: [{ kind: "omit-stdin", reading: normal }] }));
  assert.throws(() => reviewCheck(cli, false, record(normal)));
});

test("removing a required CLI input redacts crash paths and still tests a shorter argument", async () => {
  const output = await measureQuality(cli, async check => {
    assert.equal(check.kind, "node");
    if (!check.args.length) return { ...normal, stderr: "/temporary/private/build", exitCode: 1 };
    return { ...normal, stdout: check.args[0]!.trim() };
  }, "", new AbortController().signal);
  assert.doesNotMatch(JSON.stringify(output), /temporary/);
  assert.deepEqual(output.trials[0]?.reading, { abnormalExit: 1 });
  const reviewed = reviewCheck(cli, true, output);
  assert.deepEqual(reviewed.trials.map(t => t.outcome), ["inconclusive", "detected"]);
  assert.equal(reviewed.sensitivity, "sensitive");
  output.trials[0]!.reading = { abnormalExit: 0 };
  assert.throws(() => reviewCheck(cli, true, output));
});

test("valid defaults need only one measured counterexample, but throwing never counts", () => {
  const check: ModuleCheck = { id: "eq", kind: "module", entry: "eq.js", expectation: "Compare the arguments.",
    exportName: "default", arguments: "[1,1]", result: "true" };
  const repeat = { result: "true" };
  const trials = [{ kind: "omit-args", reading: repeat }, { kind: "omit-last-argument", reading: { result: "false" } }];
  assert.equal(reviewCheck(check, true, { ...empty, repeat, trials }).sensitivity, "sensitive");
  assert.equal(isConclusive(check, { failure: "threw" }), false);
});

test("only a measured service result can distinguish a missing write", () => {
  const get = { method: "GET", path: "/note", status: 200, response: "Ada", body: "", restart: true } as const;
  const check: ServiceCheck = { id: "note", kind: "service", entry: "service.js", expectation: "Keep my note.",
    requests: [{ ...get, method: "POST", body: "Ada", restart: false }, get] };
  const repeat = { rows: null, responses: [false, true].map(restarted => ({ restarted, body: "Ada", status: 200 })) };
  for (const [status, expected] of [[404, "sensitive"], [503, "inconclusive"]] as const) {
    const reading = { rows: null, responses: [{ status, restarted: false, body: "Missing" }] };
    const result = reviewCheck(check, true, { ...empty, repeat, trials: [{ kind: "omit-write", reading }] });
    assert.equal(result.sensitivity, expected);
  }
});

test("repeating a choice can expose a response when omitting it hides the preview", () => {
  const check: WebCheck = { kind: "web", entry: "index.html", id: "preview", expectation: "Show the current number.",
    width: 375, height: 700, actions: ["#one", "#two"].map(selector => ({ action: "click", selector })),
    assertion: { selector: "output", property: "text", equals: "12" } };
  const reading = { failure: null, errors: 0, blockedRequests: 0, actual: "12", completed: 2 };
  assert.deepEqual(counterexamples(check)[1], { kind: "repeat-action",
    trial: { ...check, actions: [...check.actions, check.actions[1]] } });
  const trials = [
    { kind: "omit-action", reading: { ...reading, completed: 1, actual: null, failure: "assertion" } },
    { kind: "repeat-action", reading: { ...reading, completed: 3, actual: "122" } },
  ];
  const proof = { ...empty, repeat: reading, steps: [0, 1, 2], trials };
  assert.equal(reviewCheck(check, true, proof).sensitivity, "sensitive");
  assert.throws(() => reviewCheck(check, true, { ...proof, steps: [0, 2] }));
  assert.throws(() => reviewCheck(check, true, { ...proof, repeat: { ...reading, acknowledgement: "unexpected" } }));
});

test("review policy is pinned, derived criteria are reserved and legacy plans are unchanged", () => {
  const ordinary = projectPlan("titles", digest, spec);
  assert.equal(ordinary.reviewPolicy, undefined);
  assert.equal(ordinary.criteria.length, 1);
  assert.throws(() => parsePlan({ ...strict, reviewPolicy: "observe-v1" }), /criteria/);
  assert.throws(() => projectPlan("titles", digest, { ...spec, checks: [{ ...cli, id: "Acceptance-Review" }] },
    undefined, undefined, undefined, "strict-v1"), /Reserved/);
  const state = transition(undefined, { type: "planned", plan: strict });
  assert.throws(() => transition(state, { type: "revised", actor: "owner", reason: "Change policy",
    plan: parsePlan({ ...ordinary, revision: 2 }) }), /revision/);
});

test("both planning passes preserve the policy and the repair prompt contains only public guidance", t => {
  const dir = mkdtempSync(join(tmpdir(), "hecue-projection-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, cli.entry), "console.log('Hello')");
  const mapped = projectPlan("titles", digest, { ...spec, checks: [] }, { maxCalls: 4, includesPlanning: true }, {
    stage: "mapped", entries: [{ path: cli.entry, kind: "node" }], imports: [], external: [], scripts: [],
    omitted: 0, warnings: [], primaryCount: 0, assumptions: [], risks: [], categories: [],
  }, undefined, "strict-v1");
  const { id: _id, ...base } = cli;
  const example = (category: string, text: string) => ({
    ...base, expectation: "Private text " + text, args: [text], stdout: text.trim(), category,
  });
  const first = refinePlan(mapped, { blocked: "", writable: [cli.entry], notes: ["Keep spacing inside titles."],
    checks: [example("target", " private "), example("control", "Ready")] });
  const locked = refinePlan(first, { blocked: "", notes: ["Also try tabs."], checks: [
    example("boundary", "\tTitle"), example("recovery", "Two words ")] });
  assert.equal(locked.reviewPolicy, "strict-v1");
  assert.equal(locked.criteria.at(-1)?.id, "acceptance-review");
  const payload = projectPayload(locked, dir, undefined, ["mode-conflict", "mode-conflict"]);
  assert.deepEqual(JSON.parse(payload.request).guidance, [experienceAdvice["mode-conflict"]]);
  assert.doesNotMatch(payload.request, /undefined behavior|Private text|private|Two words|primary-1/);
});

test("bounded probe failures remain inconclusive, while cancellation and ownership errors propagate", async () => {
  const stop = new AbortController();
  const data = await measureQuality(cli, async check => {
    if (check === cli) return normal;
    throw new Error("Host timed out");
  }, "", stop.signal);
  assert.equal(reviewCheck(cli, true, data).sensitivity, "inconclusive");
  await assert.rejects(measureQuality(cli, async () => {
    throw new Error("Node build drift");
  }, "", stop.signal), /drift/);
  await assert.rejects(measureQuality(cli, async () => {
    stop.abort(new Error("Canceled"));
    throw new Error("Host timed out");
  }, "", stop.signal), /Canceled/);
});

test("a weak target stops a strict task even when another feature is broken", () => {
  const other = { ...cli, id: "another" };
  const plan = projectPlan("titles", digest, { ...spec, checks: [cli, other] },
    undefined, undefined, undefined, "strict-v1");
  const gates = reviewGates(plan, [reviewCheck(cli, true, record(normal)), reviewCheck(other, false, undefined)]);
  assert.deepEqual(gates.map(g => [g.criterionId, g.outcome]), [["acceptance-review", "violated"]]);
});
