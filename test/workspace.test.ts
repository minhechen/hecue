import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { planningInput } from "../tools/project/design.ts";
import { discover } from "../tools/project/discover.ts";
import { createIntent, projectPayload } from "../tools/project/plan.ts";
import { route } from "../tools/route.ts";

const tone = "packages/paint/src/tone.ts";
const paint = "packages/paint/package.json";
const cli = "packages/app/cli.js";

function fixture(t: TestContext, files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "hecue-workspace-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries({
    "package.json": JSON.stringify({ workspaces: { packages: ["packages/*"] } }),
    [paint]: JSON.stringify({ name: "@kit/paint", exports: { ".": { import: "./src/index.ts" } },
      scripts: { test: "NEVER_SEND" } }),
    "packages/paint/src/index.ts": 'export {tone} from "./tone.ts";',
    [tone]: 'export function tone(value: string){ return value.trim() }',
    [cli]: 'import {tone} from "@kit/paint"; console.log(tone(process.argv[2]))',
    "test/tone.test.ts": "NEVER_SEND", "tools/check-self.ts": 'require("../' + tone + '");',
    "docs/tone.md": "NEVER_SEND", "sealed/probes.js": "NEVER_SEND",
    "test/ignored.ts": "NEVER_SEND", ".hecueignore": "test/ignored.ts",
    ...files,
  })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const home = join(root, ".tasks");
  return { root, home, plan: (goal: string) => createIntent(home, "task", root, goal, { maxCalls: 4 }) };
}

test("a broad request returns a local workspace map and refuses speculative managed scope", async t => {
  const { root, home, plan } = fixture(t);
  const goal = "Improve all project behavior.";
  const result = route(root, goal, "auto");
  assert.equal("next" in result && result.next, "scope");
  const { workspace } = discover(root, goal);
  assert.deepEqual(workspace.links, [{ from: cli, manifest: paint, to: "packages/paint/src/index.ts" }]);
  assert.deepEqual(workspace.manifests.find(m => m.workspace)?.exports,
    [{ specifier: "@kit/paint", entry: "packages/paint/src/index.ts" }]);
  assert.ok(workspace.omitted.outsideSelection > 0);
  assert.doesNotMatch(JSON.stringify(workspace), /ignored|sealed|NEVER_SEND/);
  await assert.rejects(plan(goal), /Name an entry/);
  await assert.rejects(plan("Repair " + cli), /workspace package import/);
  assert.equal(existsSync(home), false);
});

test("an explicit module stays callable with no workspace context or manifest content sent", async t => {
  const { root, home, plan } = fixture(t);
  const goal = "Fix spaces in ./" + tone + ".";
  const scan = discover(root, goal);
  assert.deepEqual(scan.entries, [{ path: tone, kind: "module" }]);
  assert.deepEqual(scan.workspace.context.map(c => c.kind).sort(), ["documentation", "observer", "test"]);
  assert.ok(scan.workspace.context.some(c => c.kind === "test" && c.related));
  const { state } = await plan(goal);
  assert.deepEqual(state.charges, []);
  assert.deepEqual(state.plan.project!.files, [tone, paint]);
  assert.deepEqual(state.plan.project!.share, [tone]);
  assert.deepEqual(state.plan.writable, [tone]);
  const input = join(home, "task", "input");
  for (const payload of [planningInput(state.plan, input), projectPayload(state.plan, input)]) {
    assert.doesNotMatch(JSON.stringify(payload), /NEVER_SEND|check-self|tone\.test|tone\.md|@kit|package\.json/);
  }
});

test("a self-contained web entry works while missing resources and secondary imports stop before planning", async t => {
  const { root, home, plan } = fixture(t, {
    "public/index.html": '<script src="app.js"></script>', "public/app.js": "document.title='Ready'",
    "incomplete.html": '<img src="missing.svg">',
    "first.js": "exports.ok = true;", "other.js": 'module.exports = require("./absent")',
  });
  for (const goal of ["Fix incomplete.html", "Update first.js and other.js"]) {
    const result = route(root, goal, "auto");
    assert.equal("next" in result && result.next, "scope");
    await assert.rejects(plan(goal), /local dependency/);
  }
  assert.equal(existsSync(home), false);
  const { state } = await plan("Change the page title in public/index.html.");
  assert.deepEqual(state.plan.project!.share, ["public/index.html", "public/app.js"]);
});

test("a named library stays in scope even when the request describes a CLI consumer", async t => {
  const { root, plan } = fixture(t);
  const goal = "Fix tone.ts to trim CLI titles for the web page.";
  const selection = discover(root, goal);
  assert.deepEqual(selection.entries, [{ path: tone, kind: "module" }]);
  assert.deepEqual(selection.workspace.blockers, []);
  const mapped = await plan(goal);
  assert.deepEqual(mapped.state.plan.project?.share, [tone]);
  assert.deepEqual(mapped.state.plan.writable, [tone]);
});

test("a missing, excluded or ambiguous source path never approves an unrelated fallback", async t => {
  const { root, plan, home } = fixture(t, {
    "package.json": "{}",
    "standalone.js": "console.log(process.argv[2])",
    "one/report.js": "console.log(process.argv[2])",
    "two/report.js": "console.log(process.argv[2])",
    ".hecueignore": "entry.js\n!entry.js",
    "entry.js": "NEVER_SEND",
    "sealed/output.js": "NEVER_SEND",
  });
  for (const request of ["Fix absent.js", "Fix ./absent.js", "Change sealed/output.js", "Fix report.js", "Fix entry.js",
    "Change standalone.js and missing/export.js"]) {
    const preview = route(root, request, "auto");
    assert.equal("next" in preview && preview.next, "scope");
    await assert.rejects(plan(request), /requested|unavailable/);
    assert.equal(existsSync(home), false);
  }
  const good = await plan("Fix one/report.js for my Node.js CLI.");
  assert.deepEqual(good.state.plan.project?.share, ["one/report.js"]);
});

test("two equally plausible CLI entries require a path, including nested packages without workspaces", async t => {
  const { root, plan, home } = fixture(t, {
    "package.json": "{}",
    [cli]: "console.log(process.argv[2])",
    "a/package.json": '{"bin":"cli.js"}', "a/cli.js": "console.log(process.argv[2])",
    "b/package.json": '{"bin":"cli.js"}', "b/cli.js": "console.log(process.argv[2])",
  });
  const goal = "Normalize CLI titles.";
  const result = route(root, goal, "auto");
  assert.equal("next" in result && result.next, "scope");
  await assert.rejects(plan(goal), /Several entries/);
  assert.equal(existsSync(home), false);
  assert.deepEqual((await plan("Normalize CLI titles in b/cli.js.")).state.plan.project?.share, ["b/cli.js"]);
});
