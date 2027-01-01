import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parsePlan, parseReview } from "@hecue/contracts";
import type { Receipt } from "@hecue/kernel";
import { describe } from "../tools/runtime/evidence.ts";
import { projectPlan, projectPayload } from "../tools/project/plan.ts";
import { repairBrief } from "../tools/project/repair.ts";
import { judgmentInput, saveJudgment, validateJourney, verifyJudgment } from "../tools/project/judgment.ts";

test("a web judgment binds images, covers both widths and keeps reviewer prose out of repairs", t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-frames-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "sample/evidence"), { recursive: true });
  const entry = "index.html", digest = "f".repeat(64);
  writeFileSync(join(root, entry), "<p>WRITER_ONLY</p>");
  const checks = [390, 1280, 390].map((width, i) => ({
    id: "case-" + i, expectation: "PRIVATE_EXPECTATION", kind: "web" as const, entry, width, height: 844,
    actions: [{ action: "fill" as const, selector: "#edit", value: "input-" + i }],
    assertion: { selector: "#status", property: "text" as const, equals: "ready" },
  }));
  const plan = projectPlan("sample", digest, {
    projectId: "demo", request: "Support comfortable editing", files: [entry], writable: [entry], share: [entry], checks,
  }, { includesPlanning: true, judging: true, maxCalls: 6 }, {
    stage: "locked", entries: [{ path: entry, kind: "web" }], imports: [], external: [], scripts: [],
    omitted: 0, warnings: [], primaryCount: 2, assumptions: [], risks: ["Long input"],
    categories: ["target", "control", "boundary"], questions: ["Can users review what they entered?"],
  }, undefined, "observe-v1", { writer: "author", reviewer: "observer" });
  const { projectId, taskId, revision, environmentId, writerId, request, criteria } = plan;
  const review = parseReview({ protocolVersion: 1, mode: "project", evidence: [],
    task: { projectId, taskId, revision, environmentId, writerId, request, criteria, buildId: digest,
      candidateId: "sample", attemptId: "sample" } });
  const receipt: Receipt = { review, manifest: digest, elapsedMs: 0, patch: null, artifacts: [] };
  for (const c of checks) {
    const file = "sample/evidence/" + c.id;
    const data = { reading: { actual: "ready" }, quality: { findings: [] }, irrelevant: "PRIVATE_DATA" };
    writeFileSync(join(root, file + ".json"), JSON.stringify(data));
    writeFileSync(join(root, file + ".png"), "image-" + c.width);
    for (const ext of [".json", ".png"]) receipt.artifacts.push(describe(root, file + ext, "sample." + c.id));
  }
  const packet = judgmentInput(root, plan, receipt);
  assert.equal(packet.frames.length, 2);
  assert.equal(packet.images.get("case-2"), packet.images.get("case-0"));
  assert.doesNotMatch(packet.request, /PRIVATE_|WRITER_ONLY|equals/);
  assert.match(packet.request, /input-2/);
  const item = { observation: "REVIEW_ONLY", focus: "layout", finding: "met", evidence: ["case-0"] };
  const record = (answer: unknown, id = "judge") =>
    saveJudgment(root, plan, receipt, packet, id, answer);
  for (const evidence of [[], ["other"], ["case-1", "case-1"]]) {
    assert.throws(() => record({ q1: item, q2: { ...item, evidence } }), /citation/);
  }
  assert.throws(() => record({ q1: item }), /fields/);
  const partial = record({ q1: item, q2: item }, "partial");
  assert.equal(partial.uncertain, true);
  assert.equal(partial.review.evidence.at(-1)?.outcome, "violated");
  const q1 = { ...item, evidence: ["case-0", "case-1"] };
  const result = record({ q1, q2: { ...item, finding: "violated" } });
  assert.equal(result.uncertain, false);
  const bound = { ...receipt, review: result.review, artifacts: [...receipt.artifacts, result.artifact] };
  const { judgment } = verifyJudgment(root, plan, bound);
  const prompt = projectPayload(plan, root, bound, [], judgment);
  assert.match(prompt.request, /long values/);
  assert.doesNotMatch(prompt.request, /REVIEW_ONLY|PRIVATE_|case-0|input-2/);
  const actions = [{ action: "press" as const, selector: "#hidden", key: "Space" as const }, { action: "reload" as const }];
  const sequence = checks.map(c => ({ ...c, actions }));
  const failed = { ...bound, patch: "sample/change.patch", review: { ...bound.review,
    evidence: bound.review.evidence.map(e => ({ ...e, criterionId: "case-0" })) } };
  const repair = projectPayload({ ...plan, project: { ...plan.project!, checks: sequence } }, root, failed);
  assert.match(repair.request, /keyboard/);
  assert.match(repair.request, /reload/);
  assert.doesNotMatch(repair.request, /#hidden|Space|REVIEW_ONLY|PRIVATE_|case-0/);
  const guided = { ...plan, outcomeReview: { ...plan.outcomeReview!, guidance: "targeted-v1" as const } };
  const assessment = judgmentInput(root, guided, receipt);
  const judge = (remedy: string, good = "none") => saveJudgment(root, guided, receipt, assessment, "specific", {
    q1: { ...q1, remedy: good }, q2: { ...item, finding: "violated", remedy },
  });
  for (const invalid of ["none", "constructor", "REVIEW_ONLY"]) assert.throws(() => judge(invalid), /classification/);
  assert.throws(() => judge("spacing", "state"), /classification/);
  const decision = judge("spacing");
  const observed = { ...receipt, review: decision.review, artifacts: [...receipt.artifacts, decision.artifact] };
  const checked = verifyJudgment(root, guided, observed).judgment;
  const brief = repairBrief(root, guided, [observed], checked);
  assert.deepEqual(brief?.signals, [{ symptom: "layout", cause: "spacing", context: "narrow", change: "observed" }]);
  const focused = projectPayload(guided, root, observed, [], checked, brief);
  assert.match(focused.request, /hit area/);
  assert.doesNotMatch(focused.request, /long values|wrapping|REVIEW_ONLY|PRIVATE_|case-0|input-2/);
  assert.throws(() => repairBrief(root, guided, [observed], { ...checked!, buildId: "other" }), /Unbound/);

  // A repeated overall rejection can include a newly broken user journey.
  // Compare each frozen question with its own earlier finding.
  const previous = { ...observed, manifest: "earlier",
    review: { ...observed.review, task: { ...observed.review.task, attemptId: "earlier", buildId: "earlier" } } };
  const previousResult = { ...checked!, attemptId: "earlier", buildId: "earlier" };
  const compare = (past: typeof previousResult) => repairBrief(root, guided, [previous, observed], checked, past);
  assert.equal(compare(previousResult)?.signals[0]?.change, "persisting");
  assert.equal(compare({ ...previousResult, findings: previousResult.findings.map(f => ({ ...f,
    remedy: "feedback" as const })) })?.signals[0]?.change, "observed");
  const priorFinding = previousResult.findings.map((f, i) => i === 0
    ? { ...f, remedy: "keyboard" as const, finding: "violated" as const }
    : { ...f, remedy: "none" as const, finding: "met" as const });
  const regression = compare({ ...previousResult, findings: priorFinding });
  assert.equal(regression?.signals[0]?.change, "regression");
  assert.match(regression!.strategy, /Restore lost behavior/);
  assert.throws(() => compare({ ...previousResult, attemptId: "another" }), /Unbound previous/);
  assert.throws(() => compare({ ...previousResult, findings: [...priorFinding].reverse() }), /questions changed/);

  writeFileSync(join(root, "sample/evidence/case-1.png"), "replacement");
  assert.throws(() => verifyJudgment(root, plan, bound), /source changed/);
});

test("frame selection preserves coverage questions when many states share a selector", t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-coverage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "trial/evidence"), { recursive: true });
  const entry = "index.html", digest = "a".repeat(64);
  const checks = Array.from({ length: 10 }, (_, index) => ({
    id: index < 8 ? "primary-" + (index + 1) : "additional-" + (index - 7),
    expectation: "Read the visible state after activation.", kind: "web" as const, entry,
    width: index === 0 ? 390 : 1280, height: 844,
    actions: [{ action: "click" as const, selector: "#action" + index }],
    assertion: { selector: "#list", property: "text" as const, equals: "Done" },
  }));
  const plan = projectPlan("trial", digest, {
    projectId: "demo", request: "Recover work on any screen", files: [entry], writable: [entry], share: [entry], checks,
  }, { includesPlanning: true, judging: true, maxCalls: 6 }, {
    stage: "locked", entries: [{ path: entry, kind: "web" }], imports: [], external: [], scripts: [],
    omitted: 0, warnings: [], primaryCount: 8, assumptions: [], risks: ["Recovery views"],
    categories: checks.map((_, i) => i >= 8 ? "recovery" : i === 1 ? "control" : "target"),
    questions: ["Can people see the outcome of restoring a record?"],
  }, undefined, "observe-v1", { writer: "author", reviewer: "observer", guidance: "targeted-v1" });
  const { projectId, taskId, revision, environmentId, writerId, request, criteria } = plan;
  const review = parseReview({ protocolVersion: 1, mode: "project", evidence: [],
    task: { projectId, taskId, revision, environmentId, writerId, request, criteria, buildId: digest,
      candidateId: "trial", attemptId: "trial" } });
  const receipt: Receipt = { review, manifest: digest, elapsedMs: 0, patch: null, artifacts: [] };
  for (const c of checks) {
    const file = "trial/evidence/" + c.id;
    writeFileSync(join(root, file + ".json"), JSON.stringify({ reading: { actual: "Done" }, quality: { findings: [] } }));
    writeFileSync(join(root, file + ".png"), c.id);
    for (const ext of [".json", ".png"]) receipt.artifacts.push(describe(root, file + ext, "trial." + c.id));
  }
  const old = judgmentInput(root, plan, receipt);
  const latest = judgmentInput(root, { ...plan, outcomeReview: { ...plan.outcomeReview!, guidance: "targeted-v2" } }, receipt);
  assert.equal(old.frames.length, 8);
  assert(!old.images.has("additional-1"));
  assert.equal(latest.frames.length, 8);
  for (const id of ["primary-1", "additional-1", "additional-2"]) assert(latest.images.has(id));
  assert.deepEqual(old.questions, latest.questions);
  assert.deepEqual(old.ids, latest.ids);
  assert.notEqual(old.inputDigest, latest.inputDigest);
  assert.equal(judgmentInput(root, plan, receipt).inputDigest, old.inputDigest);

  // This control is last in v2. Its pinned screenshot must survive the eight-frame limit.
  assert(!latest.images.has("primary-2"));
  const bind = (questionSources?: string[]) => parsePlan({ ...plan, intent: { ...plan.intent, questionSources },
    outcomeReview: { ...plan.outcomeReview!, guidance: "targeted-v3" } });
  for (const invalid of [undefined, ["primary-9"], ["primary-2", "additional-2"], ["explore-1"]]) {
    assert.throws(() => bind(invalid));
  }
  const linked = bind(["primary-2"]);
  const packet = judgmentInput(root, linked, receipt);
  assert.equal(packet.frames.length, 8);
  assert.equal(packet.images.get("primary-2"), 1);
  const q1 = { observation: "Result visible.", finding: "met", focus: "clarity", remedy: "none",
    evidence: ["primary-1", "additional-1"] };
  const missing = saveJudgment(root, linked, receipt, packet, "missing", { q1, q2: q1 });
  assert.equal(missing.uncertain, true);
  assert.equal(missing.review.evidence.at(-1)?.outcome, "violated");
  const complete = saveJudgment(root, linked, receipt, packet, "complete", {
    q1, q2: { ...q1, evidence: ["primary-2", "additional-1"] },
  });
  assert.equal(complete.uncertain, false);
  const bound = { ...receipt, review: complete.review, artifacts: [...receipt.artifacts, complete.artifact] };
  const { judgment } = verifyJudgment(root, linked, bound);
  assert.deepEqual(judgment.images?.[0], { caseId: "primary-2", frame: 1 });
  writeFileSync(join(root, complete.artifact.file), JSON.stringify({ ...judgment, images: [] }));
  assert.throws(() => verifyJudgment(root, linked, bound), /disagrees/);
});

test("v3 retries a crowded image budget without changing successful selections or dropping question evidence", t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-frame-budget-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "trial/evidence"), { recursive: true });
  const entry = "index.html", digest = "c".repeat(64), mib = 1024 * 1024;
  const checks = [390, 768, 1280, 768, 768].map((width, i) => ({
    id: i < 3 ? "primary-" + (i + 1) : "additional-" + (i - 2),
    expectation: "View the selected item.", kind: "web" as const, entry, width, height: 844,
    actions: [{ action: "click" as const, selector: "#item" + i }],
    assertion: { selector: "#selected", property: "text" as const, equals: "Ready" },
  }));
  const plan = projectPlan("trial", digest, {
    projectId: "demo", request: "Review a selection", files: [entry], writable: [entry], share: [entry], checks,
  }, { includesPlanning: true, judging: true, maxCalls: 6 }, {
    stage: "locked", entries: [{ path: entry, kind: "web" }], imports: [], external: [], scripts: [],
    omitted: 0, warnings: [], primaryCount: 3, assumptions: [], risks: ["Small screens"],
    categories: ["target", "control", "target", "boundary", "control"],
    questions: ["Can people see their selection?"], questionSources: ["primary-1"],
  }, undefined, "observe-v1", { writer: "author", reviewer: "observer", guidance: "targeted-v3" });
  const { projectId, taskId, revision, environmentId, writerId, request, criteria } = plan;
  const review = parseReview({ protocolVersion: 1, mode: "project", evidence: [],
    task: { projectId, taskId, revision, environmentId, writerId, request, criteria, buildId: digest,
      candidateId: "trial", attemptId: "trial" } });
  function evidence(wideBytes: number) {
    const receipt: Receipt = { review, manifest: digest, elapsedMs: 0, patch: null, artifacts: [] };
    for (const [i, c] of checks.entries()) {
      const file = "trial/evidence/" + c.id;
      writeFileSync(join(root, file + ".json"), JSON.stringify({ reading: { actual: "Ready" }, quality: { findings: [] } }));
      // The two small tablet captures are byte-identical and share a slot.
      writeFileSync(join(root, file + ".png"), Buffer.alloc([7 * mib, mib, wideBytes, 4 * mib, mib][i]!, i === 4 ? 1 : i));
      for (const ext of [".json", ".png"]) receipt.artifacts.push(describe(root, file + ext, "trial." + c.id));
    }
    return receipt;
  }
  const fits = judgmentInput(root, plan, evidence(mib));
  assert.deepEqual([...fits.images], [["primary-1", 1], ["additional-1", 2], ["primary-3", 3]]);
  const crowded = evidence(4 * mib);
  const legacy = (guidance: "targeted-v1" | "targeted-v2") => parsePlan({ ...plan,
    outcomeReview: { ...plan.outcomeReview!, guidance }, intent: { ...plan.intent, questionSources: undefined } });
  assert.equal(judgmentInput(root, legacy("targeted-v1"), crowded).images.get("primary-2"), 2);
  assert.throws(() => judgmentInput(root, legacy("targeted-v2"), crowded), /viewport width/);
  const packet = judgmentInput(root, plan, crowded);
  assert.deepEqual(packet.frames.map(f => f.length), [7 * mib, mib, 4 * mib]);
  assert.deepEqual([...packet.images], [["primary-1", 1], ["primary-2", 2], ["primary-3", 3], ["additional-2", 2]]);
  assert.equal(judgmentInput(root, plan, crowded).inputDigest, packet.inputDigest);
  const pinned = parsePlan({ ...plan, intent: { ...plan.intent,
    questions: ["Phone?", "Tablet?", "Desktop?"], questionSources: ["primary-1", "additional-1", "primary-3"] } });
  assert.throws(() => judgmentInput(root, pinned, crowded), /every question/);
  assert.throws(() => judgmentInput(root, plan, evidence(4 * mib + 1)), /viewport width/);
});

test("same-name exports in different modules stay distinguishable from the original comparison", t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-exports-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "trial/evidence"), { recursive: true });
  const digest = "a".repeat(64), files = ["api.js", "lib.js"];
  const checks = [...files, files[0]!].map((entry, i) => ({
    id: ["primary-1", "additional-1", "additional-2"][i]!, entry, expectation: "Compare returned values.",
    kind: "module" as const, exportName: "default", arguments: i === 2 ? "[3]" : "[1]", result: i === 1 ? "" : '"new"',
    ...(i === 1 && { referenceArguments: "[2]" }),
  }));
  const plan = projectPlan("trial", digest, {
    projectId: "demo", request: "Retain the original formatting.", files, writable: files, share: files, checks,
  }, { includesPlanning: true, judging: true, maxCalls: 6 }, {
    stage: "locked", entries: files.map(path => ({ path, kind: "module" as const })), imports: [],
    external: [], scripts: [], omitted: 0, warnings: [], primaryCount: 1, assumptions: [], risks: ["Whitespace."],
    categories: ["target", "control", "boundary"], questions: ["Is formatting preserved?"], questionSources: ["additional-1"],
  }, undefined, "observe-v1", { writer: "author", reviewer: "observer", guidance: "targeted-v3" });
  const { projectId, taskId, revision, environmentId, writerId, request, criteria } = plan;
  const review = parseReview({ protocolVersion: 1, mode: "project", evidence: [], task: {
    projectId, taskId, revision, environmentId, writerId, request, criteria, buildId: digest, candidateId: "trial", attemptId: "trial",
  } });
  const receipt: Receipt = { review, manifest: digest, elapsedMs: 0, patch: null, artifacts: [] };
  for (const check of checks) {
    const file = "trial/evidence/" + check.id + ".json";
    writeFileSync(join(root, file), JSON.stringify({ reading: { result: '"new"' },
      ...(check.referenceArguments && { reference: { inputDigest: digest, result: '"new"', repeat: '"new"' } }) }));
    receipt.artifacts.push(describe(root, file, "trial." + check.id));
  }
  const packet = judgmentInput(root, plan, receipt);
  const { cases } = JSON.parse(packet.request.split("\n").at(-1)!);
  assert.deepEqual(cases.slice(0, 2).map((item: { entry: string }) => item.entry), files);
  assert(!("original" in cases[0]));
  assert.deepEqual(cases[1].original, { arguments: "[2]", result: '"new"' });
});

test("button state observations require explicit scope and bounded unique accessible names", () => {
  const check = { kind: "web" as const, entry: "index.html", id: "check", expectation: "Show the active view.",
    actions: [], width: 390, height: 844, assertion: { selector: "output", property: "text" as const, equals: "Done" } };
  const journey = { messages: [], tabs: [] };
  const button = { name: "Completed", pressed: false };
  const observe = (pressed: typeof button[]) => validateJourney(check, { ...journey, pressed }, 0, true);
  observe([button, { name: "All", pressed: true }]);
  assert.throws(() => validateJourney(check, journey, 0, true));
  assert.throws(() => validateJourney(check, { ...journey, pressed: [button] }, 0));
  for (const name of ["", " x", "a\nb", "x".repeat(97)]) assert.throws(() => observe([{ ...button, name }]));
  assert.throws(() => observe([button, button]));
  assert.throws(() => observe(Array.from({ length: 9 }, (_, i) => ({ ...button, name: "View " + i }))));
});
