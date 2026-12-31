import assert from "node:assert/strict";
import { test } from "node:test";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePlan, parseProject } from "@hecue/contracts";
import { createProject, projectPayload } from "../tools/project/plan.ts";
import { load } from "../tools/runtime/journal.ts";

const command = {
  kind: "node", id: "total", expectation: "Print the total.", entry: "bin/total.cjs",
  args: [], stdin: "2 3", stdout: "5\n", stderr: "", exitCode: 0,
};
const spec = {
  projectId: "settings", request: "Calculate the sum.", files: ["bin/total.cjs", "sum.js"],
  writable: ["sum.js"], share: ["sum.js"], checks: [command],
};

test("project specs bind relative files, visible scope and independent cases", () => {
  assert.deepEqual(parseProject(spec), spec);
  for (const file of ["../outside", "lib/../other", "lib//x", "/etc/file", "a\\b", ".git/main",
    "a/.env", "node_modules/x", "credentials.pem", "SUM.js", "test\n"]) {
    assert.throws(() => parseProject({ ...spec, files: [...spec.files, file] }), TypeError);
  }
  for (const change of [
    { writable: ["extra.js"] }, { share: ["other.js"] }, { checks: [] }, { checks: [command, command] },
    { checks: [{ ...command, entry: "other.cjs" }] }, { checks: [{ ...command, shell: true }] },
    { checks: [{ ...command, kind: "shell" }] }, { checks: [{ ...command, exitCode: 256 }] },
  ]) assert.throws(() => parseProject({ ...spec, ...change }), TypeError);
});

test("only declared inputs enter a task and only shared files reach a managed proposal", async t => {
  const base = mkdtempSync(join(tmpdir(), "hecue-input-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "tasks");
  const input = join(home, "total", "input");
  mkdirSync(join(base, "bin"));
  writeFileSync(join(base, "bin/total.cjs"), "private driver");
  writeFileSync(join(base, "sum.js"), "exports.sum = () => 0;");
  writeFileSync(join(base, ".env"), "not an input");
  const planned = await createProject(home, "total", base, spec, { maxCalls: 1 });
  const { plan } = planned.state;
  assert.equal(plan.mode, "project");
  assert.deepEqual(readdirSync(input).sort(), ["bin", "sum.js"]);
  assert.deepEqual(await load(join(home, "total")), planned);
  writeFileSync(join(base, "sum.js"), "external edit");
  const payload = projectPayload(plan, input);
  assert.equal(payload.files.length, 1);
  assert.equal(payload.files[0]!.content, "exports.sum = () => 0;");
  assert.doesNotMatch(JSON.stringify(payload), /private driver|bin\/total|2 3|stdout|not an input|external edit/);
  assert.throws(() => parsePlan({ ...plan, mode: "rehearsal" }), /scope/);
  assert.throws(() => parsePlan({ ...plan, project: { ...plan.project, share: [] } }), /scope/);
  assert.throws(() => parsePlan({ ...plan, criteria: [{ ...plan.criteria[0], required: false }] }), /criteria/);
  await assert.rejects(createProject(home, "total", base, spec), /EEXIST/);
  assert.equal(readFileSync(join(input, "sum.js"), "utf8"), payload.files[0]!.content);
  symlinkSync(join(base, "bin"), join(base, "alias"));
  linkSync(join(base, "sum.js"), join(base, "hard"));
  for (const path of ["alias/total.cjs", "hard"]) {
    await assert.rejects(createProject(home, "invalid", base, { ...spec, files: [...spec.files, path] }), /link|independent/);
  }
  assert.deepEqual(readdirSync(home), ["total"]);
});
