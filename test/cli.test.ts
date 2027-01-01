import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { append, load } from "../tools/runtime/journal.ts";

function operator(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hecue-cli-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  function execute(...args: string[]) {
    return spawnSync(process.execPath, ["tools/cli.ts", ...args], {
      env: { ...process.env, HECUE_HOME: home }, timeout: 30000, encoding: "utf8",
    });
  }
  function run(...args: string[]) {
    const value = execute(...args);
    assert.equal(value.status, 0, value.stderr);
    return JSON.parse(value.stdout);
  }
  function denied(...args: string[]) {
    const value = execute(...args);
    assert.equal(value.status, 1);
    return value.stderr;
  }
  return { home, run, denied, execute };
}

test("the CLI and workspace packages agree with the checkout version", t => {
  const version = readFileSync("VERSION", "utf8").trim();
  const { execute } = operator(t);
  const reported = execute("--version");
  assert.equal(reported.status, 0, reported.stderr);
  assert.equal(reported.stdout.trim(), version);
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  assert.equal(lock.version, version);
  for (const dir of ["", "packages/contracts", "packages/kernel"]) {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    assert.equal(pkg.version, version, pkg.name);
    assert.equal(lock.packages[dir].version, version, pkg.name);
  }
});

test("first use previews the checks and recovers from duplicate and missing task IDs without running code", t => {
  const { home, run, denied, execute } = operator(t);
  const help = execute("--help").stdout;
  assert.match(help, /node tools\/cli\.ts plan poster my-task/);
  assert.match(help, /node tools\/cli\.ts dispatch my-task/);
  const first = run("plan", "poster", "my-task");
  const preview = run("dispatch", "my-task");
  assert.equal(preview.decision.reason, "approval");
  assert.deepEqual(preview.criteria.map((c: { id: string }) => c.id), ["F1", "F2", "U1", "V1"]);
  for (const args of [["plan", "poster", "my-task"], ["demo", "poster", "my-task"],
    ["project", "my-task", home, "missing.json"], ["task", "my-task", home, "request", "codex", "3"]]) {
    assert.match(denied(...args), /already in use.*node tools\/cli\.ts show my-task.*fresh ID/);
  }
  assert.deepEqual(run("inspect", "my-task"), first);
  assert.match(denied("show", "absent"), /not found.*working directory.*HECUE_HOME/);
  assert.equal(existsSync(join(home, "absent")), false);
  mkdirSync(join(home, "occupied"));
  assert.match(denied("plan", "poster", "occupied"), /existing path.*fresh ID/);
  assert.match(denied("show", "occupied"), /Invalid task directory/);
  assert.equal(existsSync(join(home, "occupied", "state.sqlite")), false);
});

test("managed commands explain an expired grant without starting or renewing work", async t => {
  const { home, run, denied } = operator(t);
  const request = "Keep saved settings after a reload.";
  // The bundled rehearsal depends on a private HTTP fixture. Verify that
  // managed discovery refuses it, then exercise expiry on a standalone page.
  assert.match(denied("task", "expired", "examples/web/settings", request, "codex", "3"), /no local response/);
  const page = join(home, "settings");
  mkdirSync(page);
  writeFileSync(join(page, "index.html"), '<button id="save">Save</button><output>Unsaved</output>');
  run("task", "expired", page, request, "codex", "3");
  const root = join(home, "expired");
  const expired = await append(root, await load(root), { type: "approved", grant: "old", model: true, expires: 1 });
  for (const command of ["prepare", "execute"]) {
    assert.match(denied(command, "expired"), /Insufficient grant time/);
  }
  const stopped = run("dispatch", "expired", "--run");
  assert.equal(stopped.decision.reason, "grant-time");
  assert.deepEqual(stopped.attempts, []);
  assert.equal((await load(root)).digest, expired.digest);
});

test("plans reject scope and meaning changes but accept independent reviewers with a fresh grant", t => {
  const { run, denied, home } = operator(t);
  const file = join(home, "plan.json");
  const { plan } = run("plan", "poster", "sample");
  assert.match(denied("run", "sample"), /Approve/);
  const initial = run("approve", "sample");
  const revision = { ...plan, revision: 2 };
  const args = ["revise", "sample", file, "operator", "Separate the reviewers"];
  const change = structuredClone(revision);
  change.criteria[0].expectation = "Save only the preview.";
  for (const draft of [change, { ...revision, writable: ["other.html"] }]) {
    writeFileSync(file, JSON.stringify(draft));
    assert.match(denied(...args), /pinned field/);
  }
  assert.deepEqual(run("inspect", "sample"), initial);
  revision.criteria[3].reviewerIds = ["designer"];
  writeFileSync(file, JSON.stringify(revision));
  const changed = run(...args);
  assert.equal(changed.grant, null);
  assert.equal(changed.plan.revision, 2);
  assert.deepEqual(changed.plan.criteria[3].reviewerIds, ["designer"]);
  assert.equal(changed.revisions[0].actor, "operator");
  assert.equal(run("approve", "sample").phase, "ready");
});

test("invalid identifiers, unapproved exports and canceled writes have no output effects", t => {
  const { home, run, denied } = operator(t);
  assert.match(denied("plan", "settings", "../outside"), /Invalid task/);
  assert.match(denied("plan", "settings", "test", "codex"), /arguments/);
  const dest = join(home, "export");
  run("plan", "settings", "sample");
  assert.match(denied("export", "sample", dest, "--approve"), /requires/);
  assert.equal(existsSync(dest), false);
  run("approve", "sample");
  run("pause", "sample");
  run("revoke", "sample");
  assert.equal(run("resume", "sample").phase, "planning");
  const stopped = run("cancel", "sample");
  assert.match(denied("approve", "sample"), /Cannot approve/);
  assert.deepEqual(run("replay", "sample"), stopped);
});

test("unknown activity stays on hold until an exact confirmed stop, then charges one reservation", async t => {
  const { home, run, denied, execute } = operator(t);
  const root = join(home, "sample");
  run("plan", "settings", "sample");
  const { grant } = run("approve", "sample");
  const running = await append(root, await load(root), { type: "started", grant: grant.id, paths: [],
    operation: { kind: "baseline", id: "active", hypothesis: "Measure input.", prediction: "Collect evidence.",
      started: Date.now() - 5000, limitMs: 1000 } });
  assert.match(denied("recover", "sample"), /unknown/);
  assert.match(denied("reconcile", "sample", "other", "--confirmed-stopped"), /Reconcile/);
  assert.deepEqual(await load(root), running);
  const held = run("reconcile", "sample", "active", "--confirmed-stopped");
  assert.equal(held.phase, "waiting");
  assert.equal(held.cost.spentMs, 1000);
  assert.match(execute("show", "sample").stdout, /Operator confirmed no outstanding effect/);
  assert.match(denied("reconcile", "sample", "active", "--confirmed-stopped"), /Reconcile/);
  const copy = join(home, "copy");
  assert.equal(run("migrate", "sample", copy).digest, held.digest);
  assert.deepEqual(await load(root), await load(copy));
  const next = run("resume", "sample");
  assert.equal(next.phase, "ready");
  assert.equal(next.attempts.length, 1);
  assert.doesNotMatch(execute("show", "sample").stdout, /Stopped/);
});

test("a managed task binds its transmission grant, caller quota and stop threshold before launch", t => {
  const { run, denied, home } = operator(t);
  for (const n of ["0", "4", "1.5", "1x"]) {
    assert.match(denied("plan", "poster", "invalid", "codex", n), /Invalid managed/);
  }
  assert.equal(existsSync(join(home, "invalid")), false);
  const planned = run("plan", "settings", "managed", "codex", "1", "--stop-tokens", "5000");
  assert.deepEqual(planned.meter.limit, { maxCalls: 1, maxTokens: 5000 });
  assert.equal(planned.meter.calls, 0);
  assert.match(denied("approve", "managed", "--other"), /approval/);
  assert.match(denied("execute", "managed"), /Approve/);
  const approved = run("approve", "managed", "--send-synthetic");
  assert.equal(approved.grant.model, true);
  assert.deepEqual(run("replay", "managed"), approved);
  run("revoke", "managed");
  assert.match(denied("execute", "managed"), /Approve/);
  assert.equal(run("inspect", "managed").meter.calls, 0);
});

test("the CLI locks an allocation alongside a token stop and never treats it as a provider cap", t => {
  const { home, run, denied, execute } = operator(t);
  const file = join(home, "allocation.json");
  const rates = { currency: "USD", limitMicros: 150, overheadMicros: 20, writerMicros: 130, reviewerMicros: 50 };
  writeFileSync(file, JSON.stringify(rates));
  const task = run("plan", "settings", "funded", "codex", "2", "--allocation", file, "--stop-tokens", "500");
  assert.equal(task.meter.limit.maxTokens, 500);
  assert.equal(task.meter.allocation.remainingMicros, 130);
  assert.match(execute("show", "funded").stdout, /130 remaining/);
  const blocked = run("plan", "settings", "capped", "codex", "2", "--hard-limit-micros", "150", "--allocation", file);
  assert.match(denied("approve", "capped", "--send-synthetic"), /hard spending limit/);
  assert.deepEqual(run("replay", "capped"), blocked);
  writeFileSync(file, JSON.stringify({ ...rates, reviewerMicros: 0 }));
  assert.match(denied("plan", "settings", "invalid", "codex", "2", "--allocation", file), /Invalid allocation/);
  assert.equal(existsSync(join(home, "invalid")), false);
  writeFileSync(file, JSON.stringify({ ...rates, limitMicros: 19 }));
  assert.match(denied("plan", "settings", "retry", "codex", "2", "--allocation", file), /overhead/);
  assert.equal(existsSync(join(home, "retry")), false);
  writeFileSync(file, JSON.stringify(rates));
  assert.equal(run("plan", "settings", "retry", "codex", "2", "--allocation", file).phase, "planning");
  assert.deepEqual(run("dispatch", "funded").usage.allocation, task.meter.allocation);
});

test("strict monetary controls fail closed including a zero currency limit", t => {
  const { run, denied } = operator(t);
  for (const amount of [0, 1000000]) {
    const task = "zero-" + amount;
    const h = run("plan", "settings", task, "codex", "1", "--hard-limit-micros", String(amount));
    assert.match(h.next, /currency caps/);
    assert.match(denied("approve", task, "--send-synthetic"), /hard spending limit/);
    assert.deepEqual(run("inspect", task), h);
  }
});

test("project transfer is separate from example approval and binds a frozen file list", t => {
  const { run, denied, home } = operator(t);
  const recipe = join(home, "project.json");
  const entry = "word.mjs";
  writeFileSync(join(home, entry), "console.log(process.argv[2]);");
  const spec = {
    projectId: "poster", request: "Normalize case.", files: [entry], writable: [entry], share: [entry],
    checks: [{ id: "word", kind: "node", expectation: "Use title case.", entry, args: ["title"],
      stdin: "", stdout: "Title\n", stderr: "", exitCode: 0 }],
  };
  writeFileSync(recipe, JSON.stringify(spec));
  const plan = run("project", "titles", home, recipe, "codex", "1", "--stop-tokens", "10000");
  assert.equal(plan.mode, "project");
  assert.equal(plan.plan.writerId, "codex-writer");
  assert.deepEqual(plan.plan.project.share, [entry]);
  assert.equal(plan.meter.limit.maxTokens, 10000);
  assert.match(denied("approve", "titles", "--send-synthetic"), /approval/);
  assert.match(denied("execute", "titles"), /Approve/);
  assert.deepEqual(run("inspect", "titles"), plan);
  const approved = run("approve", "titles", "--send-project");
  assert.equal(approved.grant.model, true);
  assert.equal(approved.meter.calls, 0);
  writeFileSync(recipe, JSON.stringify({ ...spec, share: [] }));
  assert.match(denied("project", "excluded", home, recipe, "codex", "1"), /scope/);
  assert.equal(existsSync(join(home, "excluded")), false);
  assert.deepEqual(run("replay", "titles"), approved);
  run("plan", "settings", "synthetic", "codex", "1");
  assert.match(denied("approve", "synthetic", "--send-project"), /approval/);
});

test("request tasks require their own sharing grant and charge nothing for local mapping", t => {
  const { home, run, denied } = operator(t);
  const file = "title.mjs";
  writeFileSync(join(home, file), "export function title(input) { return input; }");
  const goal = "Normalize titles in the exported function.";
  const scan = run("scan", home, goal);
  assert.deepEqual(scan.entries, [{ kind: "module", path: file }]);
  for (const budget of ["2", "6"]) {
    assert.match(denied("task", "titles", home, goal, "codex", budget), /limits/);
  }
  const first = run("task", "titles", home, goal, "codex", "4");
  assert.equal(first.plan.intent.stage, "mapped");
  assert.equal(first.meter.calls, 0);
  assert.equal(first.plan.modelLimit.includesPlanning, true);
  assert.match(denied("run", "titles"), /complete acceptance/);
  assert.match(denied("approve", "titles", "--send-project"), /approval/);
  assert.match(denied("approve", "titles", "--send-synthetic"), /approval/);
  assert.match(denied("prepare", "titles"), /Approve/);
  assert.equal(run("inspect", "titles").meter.calls, 0);
});

test("only an explicit outcome grant allows separate model roles and rendered evidence", t => {
  const { run, denied, home } = operator(t);
  writeFileSync(join(home, "index.html"), "<button>Save</button>");
  const task = ["task", "outcome", home, "Show that the last edit was saved.", "codex"];
  const option = ["--outcome-review", "model-a", "model-b"];
  assert.match(denied(...task, "4", "--outcome-review", "model-a", "model-a"), /distinct/);
  for (const n of ["3", "9"]) assert.match(denied(...task, n, ...option), /limits/);
  const first = run(...task, "6", ...option, "--strict-review");
  assert.equal(first.plan.reviewPolicy, "strict-v1");
  assert.deepEqual(first.plan.outcomeReview, { writer: "model-a", reviewer: "model-b", guidance: "targeted-v3" });
  assert.match(first.meter.inputs, /screenshots/);
  assert.equal(first.plan.intent.browserControls, "native-v1");
  assert.doesNotMatch(first.meter.inputs, /pressed states/);
  const accessible = run("task", "filters", home, "Expose the current selection to assistive technology.",
    "codex", "4", ...option);
  assert.equal(accessible.plan.intent.browserControls, "pressed-v1");
  assert.match(accessible.meter.inputs, /pressed states/);
  assert.equal(first.meter.calls, 0);
  assert.match(denied("approve", "outcome", "--send-task"), /approval/);
  assert.match(denied("approve", "outcome", "--send-project"), /approval/);
  const approved = run("approve", "outcome", "--send-outcomes");
  assert.equal(approved.grant.model, true);
  assert.equal(approved.meter.calls, 0);
  assert.match(denied("extend", "outcome", "8", "--send-outcomes"), /eligible/);
});
