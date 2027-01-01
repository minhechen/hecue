import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { ProposalError, type ModelRequest, type ProjectFiles } from "../tools/host/edits.ts";

// Load runtime modules only after replacing both host boundaries in a fresh process.
if (process.argv[2] === "--offline-fixture") {
  const base = mkdtempSync(join(tmpdir(), "hecue-outcome-"));
  try { await exercise(base); } finally { rmSync(base, { recursive: true, force: true }); }
} else {
  test("independent review rejects, retries, verifies and stops on insufficient evidence", () => {
    const child = spawnSync(process.execPath, ["--experimental-test-module-mocks", import.meta.filename, "--offline-fixture"],
      { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8", timeout: 90_000 });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  });
}

async function exercise(base: string) {
  const entry = "cli.cjs";
  const sources = ["text", 'text.replace(/^[ \\t]+|[ \\t]+$/g, "")', "text.trim()"].map(expression =>
    '// SOURCE_ONLY\nconst text = process.argv[2] ?? "";\nconsole.log(' + expression + ');\n');
  // The real Node observer still runs with its permission flags. Only allow
  // the three trusted programs above in this portable test of the review loop.
  mock.module("../tools/host/isolation.ts", { exports: {
    pinnedVersion: "test", checkIsolation() {},
    isolated(cwd: string, file: string, online = false) {
      assert.equal(file, process.execPath);
      assert.equal(online, false);
      assert.ok(sources.includes(readFileSync(join(cwd, entry), "utf8")));
      return { file, args: [], cwd, env: {} };
    },
  } });

  const models = { writer: "writer", reviewer: "reviewer" };
  const usage = { inputTokens: 9, outputTokens: 6 };
  const questions = ["Is the title easy to distinguish from surrounding whitespace?",
    "Do mixed-case labels and punctuation remain legible?"];
  const calls: string[] = [];
  // Inject these decisions deliberately. The test exercises the response to
  // disagreement, not an artificial claim about a reviewer's accuracy.
  const decisions = ["violated", "met", "insufficient"];
  let edits = 0, guided = false, rejected = false;
  function check(category: string, arg: string) {
    return { kind: "node", category, entry, expectation: "PRIVATE_EXPECTATION print just the title.",
      args: [arg], stdin: "", stdout: arg.trim() + "\n", stderr: "", exitCode: 0 };
  }
  async function charge(options: ModelRequest, role: keyof typeof models, operation: string) {
    assert.equal(options.model, models[role]);
    await options.beforeLaunch();
    calls.push(operation);
    await options.onUsage(usage);
  }
  mock.module("../tools/host/codex.ts", { exports: {
    probeCodex: assert.fail, proposeWithCodex: assert.fail,
    async planWithCodex(options: ModelRequest & { schema: { required: string[] }; frames?: Buffer[] }) {
      const { request, schema } = options;
      if (schema.required.includes("writable")) {
        await charge(options, "writer", "design");
        assert.match(request, /SOURCE_ONLY/);
        return { blocked: "", writable: [entry], notes: ["PRIVATE_ASSUMPTION Preserve spelling."],
          checks: [check("target", "  Market Day  "), check("control", "MiXeD")] };
      }
      if (schema.required.includes("questions")) {
        await charge(options, "reviewer", "challenge");
        assert.doesNotMatch(request, /PRIVATE_|"stdout"|"expectation"/);
        return { blocked: "", questions: guided ? questions.map((question, i) =>
          ({ question, caseId: i ? "primary-2" : "additional-1" })) : questions, notes: ["PRIVATE_RISK Include tabs and punctuation."],
          checks: [check("boundary", "\tNorth Pier\t"), check("control", "Hello!")] };
      }
      await charge(options, "reviewer", "judge");
      assert.match(request, /independent outcome reviewer/i);
      assert.deepEqual(schema.required, ["q1", "q2", "q3"]);
      assert.equal(options.frames?.length ?? 0, 0);
      assert.doesNotMatch(JSON.stringify(options), /SOURCE_ONLY|PRIVATE_|process\.argv|text\.replace|console\.log/);
      const packet = JSON.parse(request.split("\n").at(-1)!);
      assert.deepEqual(Object.keys(packet).sort(), ["cases", ...(packet.comparisons ? ["comparisons"] : []), "goal", "questions", ...(guided ? ["requiredEvidence"] : [])]);
      if (guided) assert.deepEqual(packet.requiredEvidence, { q2: "additional-1", q3: "primary-2" });
      assert.deepEqual([packet.questions.q2, packet.questions.q3], questions);
      assert.equal(packet.cases.length, 4);
      for (const item of packet.cases) assert.deepEqual(Object.keys(item).sort(), ["id", "kind", "observed", "stimulus"]);
      assert.deepEqual(packet.cases[0].stimulus, { args: ["  Market Day  "], stdin: "" });
      assert.deepEqual(packet.cases[0].observed, { stdout: "Market Day\n", stderr: "", exitCode: 0 });
      if (packet.comparisons) {
        assert.equal(packet.comparisons.length, 4);
        assert(packet.comparisons.every((c: { repeatMatched: boolean }) => c.repeatMatched));
        assert.equal(packet.comparisons[0].probes[0].changed, true);
        calls[calls.length - 1] = "supplement";
      }
      const finding = decisions.shift();
      assert.ok(finding, "Unexpected extra judgment");
      const answer = (observation: string, id: string, status = "met") =>
        ({ finding: status, focus: "clarity", observation, evidence: [id],
          ...(guided && { remedy: status === "violated" ? "transform" : "none" }) });
      return {
        q1: answer("PRIVATE_REVIEW The title is shown on one line.", "primary-1", finding === "mixed" ? "insufficient" : finding),
        q2: answer("The tabbed title has no leading whitespace.", "additional-1", finding === "mixed" ? "violated" : "met"),
        q3: answer("The mixed-case title keeps both capitals.", "primary-2"),
      };
    },
    async proposeProjectWithCodex(options: ModelRequest & { files: ProjectFiles }) {
      await charge(options, "writer", "candidate");
      assert.equal(options.files[0]?.content, sources[edits]);
      assert.doesNotMatch(JSON.stringify(options), /PRIVATE_|Market Day|MiXeD|North Pier|Hello!/);
      for (const question of questions) assert.ok(!options.request.includes(question));
      const payload = JSON.parse(options.request);
      if (guided) {
        if (!rejected) {
          assert.equal(options.retryHint, undefined);
          rejected = true;
          throw new ProposalError("anchor");
        }
        assert.equal(options.retryHint, edits === 0 ? "anchor" : undefined);
        if (edits === 1) {
          assert.equal(payload.repair.signals.length, 1);
          assert.equal(payload.repair.signals[0].cause, "transform");
          assert.match(payload.repair.actions[0], /representation boundaries/);
          assert.equal(payload.outcomeGuidance, undefined);
        }
      } else {
        assert.deepEqual(payload.outcomeGuidance, edits === 0 ? undefined :
          ["Make the current state and the next action understandable at a glance."]);
      }
      const content = sources[++edits];
      assert.ok(content, "Unexpected extra repair");
      return { usage, replacements: [{ path: entry, content }] };
    },
  } });

  const { createIntent } = await import("../tools/project/plan.ts");
  const { observeNode } = await import("../tools/project/node.ts");
  const { verifyProject } = await import("../tools/project/observe.ts");
  const { describe } = await import("../tools/runtime/evidence.ts");
  const { append, load } = await import("../tools/runtime/journal.ts");
  const { executeManaged, perform } = await import("../tools/runtime/run.ts");
  const { dispatch } = await import("../tools/runtime/dispatch.ts");
  const { exportBundle, report, verifyBundle } = await import("../tools/runtime/report.ts");
  const home = join(base, "tasks"), project = join(base, "project");
  mkdirSync(project);
  async function run(id: string, original: string) {
    writeFileSync(join(project, entry), original);
    const root = join(home, id);
    const mapped = await createIntent(home, id, project, "Trim CLI titles while preserving spelling and punctuation.",
      { maxCalls: guided ? 7 : 6 }, undefined, "observe-v1", guided ? { ...models, guidance: "targeted-v3" } : models);
    const granted = await append(root, mapped, { type: "approved", grant: "approved", model: true, expires: Date.now() + 600_000 });
    const planning = await dispatch(root, granted, ["--action", "plan", "--run"]);
    assert.deepEqual(planning.attempts.map(a => a.kind), ["design", "challenge"]);
    const locked = await load(root);
    assert.deepEqual(locked.state.plan.intent?.questions, questions);
    assert.equal(locked.state.receipts.length, 0);
    const execution = await dispatch(root, locked, ["--run"]);
    assert.equal(execution.attempts[0]?.kind, "baseline");
    const history = await load(root);
    assert.equal(execution.digest, history.digest);
    assert.equal((await dispatch(root, history, ["--run"])).digest, history.digest);
    assert.equal(readFileSync(join(project, entry), "utf8"), original);
    return { root, history, data: report(root, history) };
  }

  const { root, history, data } = await run("retry", sources[0]!);
  assert.deepEqual(calls, ["design", "challenge", "candidate", "judge", "candidate", "judge"]);
  assert.equal(data.phase, "finished");
  assert.equal(data.meter?.calls, 6);
  assert.match(data.meter!.inputs, /screenshots/);
  assert.deepEqual(data.meter?.reservations.map(r => r.model), ["writer", "reviewer", "writer", "reviewer", "writer", "reviewer"]);
  assert.deepEqual(data.builds.map(build => build.status), ["failed", "failed", "passed"]);
  const short = { ...history, state: { ...history.state, phase: "ready" as const, builds: 1,
    receipts: history.state.receipts.slice(0, 2), charges: history.state.charges.slice(0, 5) } };
  await assert.rejects(perform(root, short, { kind: "codex" }), /Reserve enough calls/);
  assert.deepEqual(data.builds.map(build => build.review.evidence.find(e => e.criterionId === "outcome-review")?.outcome),
    [undefined, "violated", "met"]);
  const events = history.events.map(event => event.type === "judged" ? { ...event, uncertain: true } : event);
  assert.throws(() => report(root, { ...history, events }), /Journal and recorded outcome judgment disagree/);
  const bundle = join(base, "bundle");
  assert.equal(exportBundle(root, history, bundle, true).status, "passed");
  const markdown = readFileSync(join(bundle, "REPORT.md"), "utf8");
  assert.match(markdown, /PRIVATE_REVIEW/);
  assert.match(markdown, /Reproduction repeats deterministic checks only/);
  const reproduced = await verifyBundle(bundle, join(base, "reproduced"));
  assert.equal(reproduced.modelCalls, 0);
  assert.equal(reproduced.results.length, 3);
  assert.equal(reproduced.results[2]!.fresh.length, 4);
  const restored = join(base, "restored");
  await verifyBundle(bundle, restored, true);
  assert.equal(readFileSync(join(restored, entry), "utf8"), sources[2]);
  // A held-out input exercises the actual difference between the two repairs.
  const holdout = { ...check("boundary", "\u00a0Harbour\u00a0"), id: "holdout", kind: "node" as const };
  const measure = (work: string) => observeNode(holdout, work, AbortSignal.timeout(5_000));
  assert.notEqual((await measure(join(base, "reproduced", "build-1"))).stdout, holdout.stdout);
  assert.equal((await measure(restored)).stdout, holdout.stdout);

  const artifact = data.builds[2]!.artifacts.find(item => item.file.endsWith(".judgment.json"));
  assert.ok(artifact);
  const path = join(bundle, artifact.file);
  const recorded = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(recorded.model, models.reviewer);
  recorded.findings[0].evidence = ["unobserved-case"];
  writeFileSync(path, JSON.stringify(recorded));
  await assert.rejects(verifyBundle(bundle), /drift/i);
  // Even a matching file digest cannot make an unsupported citation eligible.
  const receipt = history.state.receipts[2]!;
  const artifacts = receipt.artifacts.map(item => item.file === artifact.file
    ? describe(bundle, item.file, item.sourceId) : item);
  assert.throws(() => verifyProject(bundle, { ...receipt, artifacts }, data.plan), /evidence citation/);

  const stopped = await run("uncertain", sources[2]!);
  assert.deepEqual(calls.slice(6), ["design", "challenge", "judge"]);
  assert.equal(stopped.data.phase, "waiting");
  assert.equal(stopped.data.delivery, "preview");
  assert.equal(stopped.history.state.builds, 0);
  assert.ok(stopped.history.state.controlDiscrepancy);
  assert.deepEqual(await executeManaged(stopped.root, stopped.history), stopped.history);
  assert.equal(decisions.length, 0);

  // One metered proposal has no unambiguous anchor. Recover from the same
  // verified input, then use a new independent rejection to guide the repair.
  guided = true;
  edits = 0;
  decisions.push("violated", "met");
  const next = await run("guided", sources[0]!);
  assert.equal(next.data.phase, "finished");
  assert.deepEqual(calls.slice(9), ["design", "challenge", "candidate", "candidate", "judge", "candidate", "judge"]);
  assert.equal(next.data.meter?.calls, 7);
  assert.deepEqual(next.data.execution, { attemptedEdits: 3, measuredEdits: 2, acceptedEdit: 3,
    automaticCorrections: [{ operationId: next.data.interruptions[0]!.operationId, hint: "anchor" }], operatorEvents: 0 });
  assert.deepEqual(next.data.builds.map(b => b.status), ["failed", "failed", "passed"]);
  assert.equal(next.data.builds[1]?.repair?.signals[0]?.cause, "transform");
  const exhausted = report(next.root, { ...next.history, state: { ...next.history.state,
    phase: "waiting", charges: next.history.state.charges.slice(0, 5), receipts: next.history.state.receipts.slice(0, 2) } });
  assert.match(exhausted.next, /Build limit reached/);
  assert.equal(decisions.length, 0);
  decisions.push("insufficient", "met");
  const unchanged = await run("supplement", sources[2]!);
  assert.deepEqual(calls.slice(-4), ["design", "challenge", "judge", "supplement"]);
  assert.equal(unchanged.data.phase, "finished");
  assert.equal(unchanged.data.meter?.calls, 4);
  assert.equal(unchanged.data.execution?.attemptedEdits, 0);
  assert.equal(unchanged.data.builds[0]!.manifest, unchanged.data.plan.inputDigest);
  assert.equal(unchanged.data.builds[0]!.preliminary?.review.evidence.at(-1)?.outcome, "unavailable");
  const supplemented = join(base, "supplement-delivery");
  exportBundle(unchanged.root, unchanged.history, supplemented, true);
  await verifyBundle(supplemented, join(base, "supplement-replay"));
  const prior = join(supplemented, unchanged.data.builds[0]!.preliminary!.artifact.file);
  writeFileSync(prior, "{}");
  await assert.rejects(verifyBundle(supplemented), /drift/);
  decisions.push("insufficient", "insufficient");
  const unresolved = await run("unresolved", sources[2]!);
  assert.equal(unresolved.data.status, "pending");
  assert.equal(unresolved.data.phase, "waiting");
  assert.equal(unresolved.data.meter?.calls, 4);
  assert.equal(unresolved.data.execution?.attemptedEdits, 0);
  assert.deepEqual(calls.slice(-4), ["design", "challenge", "judge", "supplement"]);
  decisions.push("mixed");
  const conflicting = await run("mixed", sources[2]!);
  assert.equal(conflicting.data.status, "failed");
  assert.equal(conflicting.data.phase, "waiting");
  assert.equal(conflicting.data.execution?.attemptedEdits, 0);
  assert.deepEqual(calls.slice(-3), ["design", "challenge", "judge"]);
  const delivery = join(base, "guided-delivery");
  exportBundle(next.root, next.history, delivery, true);
  assert.equal((await verifyBundle(delivery, join(base, "guided-replay"))).modelCalls, 0);

  const { completeTask } = await import("../tools/runtime/complete.ts");
  async function unattended(id: string, expected: string) {
    writeFileSync(join(project, entry), sources[2]!);
    const folder = join(home, id);
    const destination = join(base, id);
    const mapped = await createIntent(home, id, project, "Trim CLI titles while preserving spelling and punctuation.",
      { maxCalls: 6 }, undefined, "observe-v1", { ...models, guidance: "targeted-v3" });
    const granted = await append(folder, mapped, { type: "approved", grant: "approved", model: true, expires: Date.now() + 600_000 });
    const before = calls.length;
    await assert.rejects(completeTask(folder, granted, destination, false), /--approve/);
    await assert.rejects(completeTask(folder, granted, join(home, "unexpected"), true), /outside/);
    const frozen = join(folder, "input", entry);
    const bytes = readFileSync(frozen);
    writeFileSync(frozen, "changed");
    await assert.rejects(completeTask(folder, granted, destination, true), /Planning input changed/);
    assert.equal(existsSync(destination), false);
    writeFileSync(frozen, bytes);
    assert.equal(calls.length, before);
    const result = await completeTask(folder, granted, destination, true);
    assert.equal(result.status, expected);
    assert.equal(result.execution?.operatorEvents, 0);
    assert.equal(result.meter?.calls, calls.length - before);
    assert.equal(result.meter?.usageComplete, true);
    assert.deepEqual(JSON.parse(readFileSync(join(destination, "result.json"), "utf8")), result);
    assert.equal(result.humanAcceptance, "pending");
    if (expected === "delivered") {
      assert.ok("changed" in result && !result.changed);
      assert.ok("report" in result && existsSync(result.report));
      assert.equal(result.meter!.calls, 3);
      assert.equal(JSON.parse(readFileSync(join(destination, "delivery/receipt.json"), "utf8")).digest, result.digest);
    } else {
      assert.equal(result.meter!.calls, 4);
      assert.throws(() => readFileSync(join(destination, "delivery/receipt.json")), /ENOENT/);
    }
    const count = calls.length;
    await assert.rejects(completeTask(folder, granted, destination + "-again", true), /fresh/);
    assert.equal(calls.length, count);
  }
  decisions.push("met", "insufficient", "insufficient");
  await unattended("whole", "delivered");
  await unattended("held", "stopped");
  const id = "interrupted-start";
  const root2 = join(home, id), output = join(base, id);
  const plan = await createIntent(home, id, project, "Trim CLI titles while preserving spelling and punctuation.",
    { maxCalls: 6 }, undefined, "observe-v1", { ...models, guidance: "targeted-v3" });
  const grant = await append(root2, plan, { type: "approved", grant: "approved", model: true, expires: Date.now() + 600_000 });
  writeFileSync(join(root2, "complete-start.json"), "{");
  const before = calls.length;
  await assert.rejects(completeTask(root2, grant, output, true), /already started/);
  assert.equal(existsSync(output), false);
  assert.equal(calls.length, before);
}
