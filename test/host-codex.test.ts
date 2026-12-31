import assert from "node:assert/strict";
import { test } from "node:test";
import type { Usage } from "@hecue/kernel";
import { proposeWithCodex, readProposal } from "../tools/host/codex.ts";
import { isolated } from "../tools/host/isolation.ts";

const source = "save(previous);";
const usage = { input_tokens: 32, cached_input_tokens: 7, output_tokens: 11 };
const answer = (payload: unknown) => ({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(payload) } });
const edit = answer({ edits: [{ before: "previous", after: "current" }] });
const done = { type: "turn.completed", usage };
const stream = (...events: unknown[]) => events.map(event => JSON.stringify(event)).join("\n");
const expected = { inputTokens: 32, outputTokens: 11, cachedInputTokens: 7 };

test("a single structured edit settles actual counts and preserves unrelated content", async () => {
  const measured: (Usage | null)[] = [];
  const result = await readProposal(stream({ type: "thread.started" }, { type: "turn.started" }, edit, done),
    source, async data => { measured.push(data); });
  assert.deepEqual(result, { replacement: "save(current);", usage: expected });
  assert.deepEqual(measured, [expected]);
});

test("an ambiguous edit, tool use or a bad result fails without erasing its measured charge", async () => {
  for (const events of [
    [answer({ edits: [{ before: "unmatched", after: "new" }] }), done],
    [answer({ edits: [{ before: "previous", after: "previous" }] }), done],
    [answer({ edits: [], token: "unexpected" }), done],
    [{ type: "item.completed", item: { type: "command_execution" } }, edit, done],
    [edit, edit, done], [done], [edit, done, { type: "thread.started" }],
  ]) {
    const measured: (Usage | null)[] = [];
    await assert.rejects(readProposal(stream(...events), source, async data => { measured.push(data); }));
    assert.deepEqual(measured, [expected]);
  }
});

test("missing, conflicting and impossible usage cannot authorize a successful proposal", async () => {
  for (const records of [
    [], [done, done], [{ type: "turn.completed" }],
    [{ type: "turn.completed", usage: { ...usage, cached_input_tokens: 33 } }],
    [{ type: "turn.completed", usage: { ...usage, output_tokens: -1 } }],
  ]) {
    const measured: (Usage | null)[] = [];
    await assert.rejects(readProposal(stream(edit, ...records), source, async data => { measured.push(data); }));
    assert.deepEqual(measured, [null]);
  }
});

test("invalid duration and pre-cancellation never reach the host", async () => {
  const request = { source, request: "edit", signal: AbortSignal.abort(), timeoutMs: 3000,
    beforeLaunch: async () => assert.fail(), unlaunched: async () => assert.fail(), onUsage: async () => assert.fail() };
  await assert.rejects(proposeWithCodex(request), /canceled/);
  await assert.rejects(proposeWithCodex({ ...request, timeoutMs: 0 }), /time budget/);
});

test("the process environment does not inherit parent keys, proxy or search path", {skip: process.platform !== "darwin"}, () => {
  const { env, args } = isolated(process.cwd(), process.execPath);
  assert.deepEqual(Object.keys(env).sort(), ["CODEX_HOME", "HOME", "LANG", "NO_COLOR", "PATH", "RUST_LOG", "TMPDIR"]);
  assert.equal(env.PATH, "/usr/bin:/bin");
  assert.doesNotMatch(args[1]!, /network-outbound/);
});

test("macOS startup can read the root directory itself without recursive access", {skip: process.platform !== "darwin"}, () => {
  for (const online of [false, true]) {
    const { args } = isolated(process.cwd(), process.execPath, online);
    const policy = args[1]!;
    assert.match(policy, /\(deny file-read\* file-write\* process-exec process-fork network\*/);
    assert.ok(policy.includes('(allow file-read* (literal "/"))'));
    assert.ok(!policy.includes('(subpath "/")'));
    assert.ok(!policy.includes('auth.json'));
    assert.equal(policy.includes('/private/var/run/mDNSResponder'), online);
    assert.equal(policy.includes('(remote tcp "*:443")'), online);
  }
});
