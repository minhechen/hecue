import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { actionNames, menu, selection, selectRequest } from "../tools/actions.ts";
import { route } from "../tools/route.ts";
import { dispatch } from "../tools/runtime/dispatch.ts";
import { append, load } from "../tools/runtime/journal.ts";
import { createTask } from "../tools/runtime/run.ts";
import { schedule } from "../tools/runtime/schedule.ts";

const goal = 'Check "keep me" and $HOME\nThen report.  ';

test("every spelling of the chat name accepts mixed-case actions without changing user text", () => {
  const request = "Read src/MyFile.TS for Task-X.\nKeep @Name and $PATH.  ";
  const general = { kind: "request", action: "auto", request };
  assert.equal(selection("AuTo"), "auto");
  for (let mask = 0; mask < 32; mask++) {
    const name = [..."hecue"].map((letter, i) => mask & (1 << i) ? letter.toUpperCase() : letter).join("");
    const link = "[@" + name + "](plugin://hecue@hecue-local)";
    for (const token of ["@" + name, "/" + name, "$" + name, "$" + name + ":HeCuE", link]) {
      assert.deepEqual(selectRequest("  " + token + "\t" + request), general);
    }
    assert.deepEqual(selectRequest("$" + name + ":"), { kind: "menu", menu });
    for (const action of actionNames) {
      const mixed = action.replace(/./g, (letter, i) => i % 2 ? letter : letter.toUpperCase());
      const token = "$" + name + ":" + mixed;
      assert.equal(selection(mixed), action);
      assert.deepEqual(selectRequest(link + " " + token + " " + request), { kind: "request", action, request });
      assert.deepEqual(selectRequest(token), { kind: "help", action, menu });
    }
  }
  for (const text of ["[@HECUE](plugin://HECUE@hecue-local)", "[@HeCue](plugin://hecue@Hecue-local)",
    "team@HeCuE", "@HECUE.org", "Explain $HeCuE:PlaN", "`/HeCue`", "/HeCuE-file"]) {
    assert.equal(selectRequest(text).kind, "unselected");
  }
  assert.equal(selectRequest("$HECUE:PlaN $hecue:REPAIR Run").kind, "conflict");
  assert.equal(selectRequest("$HeCue:Plann Run").kind, "unknown");
  assert.throws(() => selection("Plann"), /Unknown action/);
});

test("a forwarded Codex plugin mention preserves the goal and any narrower selection", () => {
  const mention = "[@hecue](plugin://hecue@hecue-local)";
  assert.deepEqual(selectRequest(mention + " " + goal), { kind: "request", action: "auto", request: goal });
  assert.equal(route("/nonexistent-hecue-checkout", mention).kind, "help");
  for (const action of actionNames) {
    const selected = { kind: "request", action, request: goal };
    assert.deepEqual(selectRequest(mention + " " + goal, action), selected);
    assert.deepEqual(selectRequest(mention + " $hecue:" + action + " " + goal), selected);
    assert.deepEqual(selectRequest("$hecue:" + action + " " + mention + " " + goal), selected);
  }
  assert.equal(selectRequest(mention + " $hecue:repair go", "plan").kind, "conflict");
  assert.equal(selectRequest(mention + " $hecue:").kind, "menu");
  for (const text of ["`" + mention + "`", mention + "extra", "Explain " + mention,
    "[@hecue](https://example.org)", "[@hecue](plugin://hecue@other)", "[@other](plugin://hecue@hecue-local)"]) {
    assert.equal(selectRequest(text).kind, "unselected");
  }
});

test("picker and literal tokens preserve the request and cannot broaden a selection", () => {
  assert.deepEqual(menu.map(m => m.selector), actionNames.map(name => "$hecue:" + name));
  for (const prefix of ["@hecue", "$HeCuE", "/hecue", "$hecue:hecue", "$hecue @HECUE"]) {
    assert.deepEqual(selectRequest(prefix + " " + goal), { kind: "request", action: "auto", request: goal });
  }
  for (const action of actionNames) {
    const chosen = { kind: "request", action, request: goal };
    assert.deepEqual(selectRequest(goal, action), chosen);
    assert.deepEqual(selectRequest("@HECUE $hecue:" + action.toUpperCase() + " " + goal), chosen);
    assert.deepEqual(selectRequest("$hecue:" + action + " @hecue " + goal, "auto"), chosen);
    assert.equal(selectRequest("$hecue:" + action).kind, "help");
  }
  assert.equal(selectRequest("$hecue:repair --run", "evidence").kind, "conflict");
  assert.equal(selectRequest("$hecue:plan $hecue:repair work").kind, "conflict");
  for (const text of ['"$hecue:plan"', "Use @hecue", "mail@hecue", "@hecue.org", "`$hecue`", "$hecue-test"]) {
    assert.equal(selectRequest(text).kind, "unselected");
  }
});

test("menu requests, unsupported actions and existing-task selectors never inspect the supplied directory", () => {
  const root = "/nonexistent-hecue-checkout";
  assert.equal(route(root, "$hecue:").kind, "menu");
  assert.equal(route(root, "$hecue:unknown --run").kind, "unknown");
  assert.equal(route(root, "@hecue").kind, "help");
  assert.equal(route(root, "$hecue:../plan run").kind, "unknown");
  for (const action of ["evidence", "challenge", "deliver", "gaps", "repair", "verify"] as const) {
    const chosen = route(root, "repair a proposed fix", action);
    assert.ok("next" in chosen && chosen.next === action && !("scope" in chosen));
  }
  const scan = route("examples/web/settings", "$hecue:scan " + goal);
  assert.ok("scope" in scan && scan.next === "stop" && scan.scope!.files.includes("index.html"));
  const fresh = route("examples/web/settings", "@hecue " + goal);
  assert.ok("scope" in fresh && fresh.next === "scope");
  assert.match(fresh.guidance, /no local response/);
});

async function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hecue-dispatch-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const task = await createTask(home, "examples/web", "sample", "settings", "codex", { maxCalls: 2, maxTokens: 5000 });
  return { task, root: join(home, "sample") };
}

test("an automatic preview describes the full scope and a selection never approves a run", async t => {
  const { root, task } = await fixture(t);
  const info = await dispatch(root, task, ["--run"]);
  assert.equal(info.effect, "stopped");
  assert.deepEqual(info.attempts, []);
  assert.ok("decision" in info && info.decision.reason === "approval");
  assert.ok("scope" in info && info.scope.shared.includes("index.html"));
  assert.ok("boundary" in info && info.boundary.includes("budget"));
  assert.equal(info.usage?.calls, 0);
  assert.equal(info.usage?.budget.maxTokens, 5000);
  assert.match(info.usage!.recipient, /Codex/);
  for (const action of actionNames) {
    const preview = await dispatch(root, task, ["--action", action]);
    assert.equal(preview.effect, "preview");
    assert.equal(preview.digest, task.digest);
    if (action === "deliver") assert.ok("ready" in preview && !preview.ready);
  }
  for (const action of ["scan", "gaps", "evidence", "deliver", "challenge"]) {
    await assert.rejects(dispatch(root, task, ["--action", action, "--run"]), /read-only/);
  }
  for (const args of [["--action", "typo"], ["--action", "scan", "--action", "auto"], ["--run", "--run"],
    ["--proposal", "x"], ["--action", "verify", "--run", "--proposal", "x"], ["--run", "--proposal", "x"]]) {
    await assert.rejects(dispatch(root, task, args));
  }
  assert.deepEqual(await load(root), task);
});

test("a plan or repair cannot run the baseline, override a pause, retry a canceled task or renew its own grant", async t => {
  const { root, task } = await fixture(t);
  const approved = await append(root, task, { type: "approved", model: true, grant: "once", expires: Date.now() + 90000 });
  for (const name of ["plan", "repair"]) {
    const result = await dispatch(root, approved, ["--run", "--action", name]);
    assert.equal(result.effect, "outside-selection");
    assert.equal(result.digest, approved.digest);
    assert.deepEqual(result.attempts, []);
  }
  const state = approved.state;
  assert.equal(schedule(root, state, state.grant!.expires).reason, "grant-time");
  assert.equal(schedule(root, { ...state, spentMs: state.plan.budget.totalMs }).reason, "task-time");
  assert.equal(schedule(root, { ...state, charges: [{ attemptId: "pending", status: "unknown", usage: null }] }).reason, "unresolved-usage");
  const paused = await append(root, approved, { type: "paused", at: Date.now() });
  const canceled = await append(root, paused, { type: "canceled", at: Date.now() });
  for (const [history, reason] of [[paused, "suspended"], [canceled, "canceled"]] as const) {
    const result = await dispatch(root, history, ["--run"]);
    assert.ok("decision" in result && result.decision.reason === reason);
    assert.equal(result.effect, "stopped");
    assert.deepEqual(result.attempts, []);
  }
  assert.equal((await load(root)).digest, canceled.digest);
});
