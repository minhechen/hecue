import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Replace the entire model host before the CLI is loaded. A corrected or revoked selection
// must stop before reaching this host. For a concurrent withdrawal, exercise the final gate.
const isolatedPlanner = String.raw`
import { mock } from "node:test";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
function unexpected() { throw new Error("Unexpected model dispatch"); }
async function planWithCodex(options) {
  const id = process.env.WITHDRAW_AT_LAUNCH;
  if (!id) unexpected();
  const payload = JSON.stringify(options);
  if (!options.request.includes("reviewing the boundary category") || payload.includes(id) ||
      /PrivateLesson|Blue Sky/.test(payload)) throw new Error("Unexpected planning disclosure");
  const { memoryCommand } = await import("./tools/memory/service.ts");
  await memoryCommand(process.env.HECUE_HOME, ["revoke", id]);
  await options.beforeLaunch();
  unexpected();
}
mock.module(pathToFileURL(join(process.cwd(), "tools/host/codex.ts")), {
  exports: { probeCodex: unexpected, proposeWithCodex: unexpected, proposeProjectWithCodex: unexpected, planWithCodex },
});
await import("./tools/cli.ts");
`;

test("consented lessons stay within their original project and cannot return after withdrawal", () => {
  test.skip(process.platform !== "darwin", "Native project isolation requires macOS");
  test.setTimeout(100_000);
  const root = mkdtempSync(join(tmpdir(), "hecue-memory-"));
  const home = join(root, "tasks");
  const source = join(root, "source");
  const copy = join(root, "copy");
  const proposal = join(root, "proposal");
  const recipe = join(root, "spec.json");
  const lesson = join(root, "lesson.json");
  const original = join(root, "original.json");
  const corrected = join(root, "corrected.json");
  const request = "Trim whitespace from CLI titles and retain the original case.";
  const scope = ["--scope", "titles", "v1", "cli"];
  const expires = new Date(Date.now() + 3_600_000).toISOString();
  const privateText = /PrivateLesson[A-Z]+/;
  const item = {
    risk: "boundary", failure: "PrivateLessonFAILURE left tabs in titles.",
    repair: "PrivateLessonINITIAL Trim both ends.", appliesWhen: "PrivateLessonSCOPE Formatting titles.",
    counterexample: "PrivateLessonEXCEPTION Preserve intentional indentation in code.",
  };
  // Each operation starts a new process. No inherited credentials or live model dispatch.
  const env = {
    HOME: root, HECUE_HOME: home, CODEX_HOME: join(root, "unused"), PATH: "/usr/bin:/bin",
    NODE_COMPILE_CACHE: join(root, "compile-cache"),
  };
  function invoke(...args: string[]) {
    const result = spawnSync(process.execPath, ["tools/cli.ts", ...args], {
      encoding: "utf8", timeout: 15_000, env,
    });
    if (result.error) throw result.error;
    return result;
  }
  function run(...args: string[]) {
    const result = invoke(...args);
    expect(result.status, args.join(" ") + "\n" + result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  }
  function deny(...args: string[]) {
    const result = invoke(...args);
    expect(result.status, args.join(" ")).toBe(1);
    expect(result.stdout + result.stderr).not.toMatch(privateText);
  }
  function task(id: string, directory = source) {
    return ["task", id, directory, request, "codex", "3"];
  }
  function blockedPlanning(taskId: string, reason: RegExp, withdraw = "") {
    const result = spawnSync(process.execPath,
      ["--experimental-test-module-mocks", "--input-type=module", "-", "prepare", taskId], {
        input: isolatedPlanner, encoding: "utf8", timeout: 15_000, env: { ...env, WITHDRAW_AT_LAUNCH: withdraw },
      });
    expect(result.status, result.error?.message ?? result.stderr).toBe(1);
    expect(result.stderr).toMatch(reason);
    expect(result.stderr + result.stdout).not.toMatch(privateText);
    const replay = run("replay", taskId);
    expect(replay.interruptions).toMatchObject([{ reason: expect.stringMatching(reason) }]);
    expect(replay.meter).toMatchObject({ calls: 0, charges: [], reservations: [] });
    expect(replay.plan.intent.stage).toBe("mapped");
    expect(JSON.stringify(replay)).not.toMatch(privateText);
  }
  try {
    for (const path of [source, copy, proposal]) {
      mkdirSync(path);
      writeFileSync(join(path, "cli.mjs"), path === proposal
        ? "console.log(process.argv[2].trim());\n" : "console.log(process.argv[2]);\n");
    }
    const check = { kind: "node", entry: "cli.mjs", stdin: "", stderr: "", exitCode: 0 };
    writeFileSync(recipe, JSON.stringify({
      projectId: "titles", request, files: [check.entry], writable: [check.entry], share: [],
      checks: [
        { ...check, id: "trim", expectation: "Remove outer whitespace.", args: ["\tBlue Sky  "], stdout: "Blue Sky\n" },
        { ...check, id: "case", expectation: "Keep mixed case.", args: ["iOS"], stdout: "iOS\n" },
      ],
    }));
    writeFileSync(lesson, JSON.stringify(item));
    run("project", "first", source, recipe, ...scope);
    run("approve", "first");
    expect(run("run", "first").status).toBe("failed");
    writeFileSync(join(proposal, "cli.mjs"), "console.log(process.argv[2].trimEnd());\n");
    expect(run("repair", "first", proposal).status).toBe("failed");
    writeFileSync(join(proposal, "cli.mjs"), "console.log(process.argv[2].trim());\n");
    const outcome = run("repair", "first", proposal);
    expect(outcome).toMatchObject({ status: "passed", phase: "finished", releaseApproved: false });
    expect(existsSync(join(home, ".memory"))).toBe(false);
    const record = ["memory", "record", "first", "trim", lesson];
    deny(...record, expires);
    deny(...record, new Date(0).toISOString(), "--consent");
    deny("memory", "record", "first", "case", lesson, expires, "--consent");
    const { id, generation } = run(...record, expires, "--consent");
    expect(id).toEqual(expect.any(String));
    deny(...record, expires, "--consent");
    expect(run("memory", "inspect", id)).toMatchObject({
      lesson: item, scope: { projectId: "titles", version: "v1", category: "cli" },
      source: { taskId: "first", criterionId: "trim" },
    });
    deny("memory", "export", id, original);
    expect(existsSync(original)).toBe(false);
    run("memory", "export", id, original, "--approve");
    expect(existsSync(original)).toBe(true);

    const off = run(...task("off"));
    expect(run("memory", "suggest", "off")).toEqual([]);
    expect(JSON.stringify(off)).not.toContain(id);
    expect(off.meter.calls).toBe(0);
    const candidate = run(...task("next"), ...scope);
    expect(candidate.plan.memory.selection).toBeUndefined();
    expect(JSON.stringify(candidate)).not.toMatch(privateText);
    const suggest = () => run("memory", "suggest", "next");
    expect(suggest()).toMatchObject([{ id }]);
    run(...task("other-checkout", copy), ...scope);
    expect(run("memory", "suggest", "other-checkout")).toEqual([]);
    for (const [key, directory, project, version, category] of [
      ["clone", copy, "titles", "v1", "cli"],
      ["other", source, "other", "v1", "cli"],
      ["changed", source, "titles", "v2", "cli"],
      ["unrelated", source, "titles", "v1", "web"],
    ] as const) {
      deny(...task(key, directory), "--scope", project, version, category, "--lesson", id);
    }
    run(...task("stale"), ...scope, "--lesson", id);
    run("approve", "stale", "--send-task-with-memory");
    const correctedText = "PrivateLessonCORRECTED Cover tabs and ordinary spaces.";
    writeFileSync(lesson, JSON.stringify({ ...item, repair: correctedText }));
    run("memory", "correct", id, lesson);
    blockedPlanning("stale", /Lesson corrected/);
    const revised = run("memory", "inspect", id);
    expect(revised.generation).toBeGreaterThan(generation);
    expect(revised.lesson.repair).toBe(correctedText);
    expect(suggest()).toMatchObject([{ id, generation: revised.generation, repair: correctedText }]);
    deny("memory", "restore", original);
    run("memory", "export", id, corrected, "--approve");
    // Simulate loss of the lesson contents while retaining the consent record.
    renameSync(join(home, ".memory", "lessons.sqlite"), join(root, "lost.sqlite"));
    deny("memory", "inspect", id);
    expect(run("memory", "restore", corrected)).toEqual(revised);
    expect(suggest()).toMatchObject([{ id, repair: correctedText }]);

    const selected = run(...task("selected"), ...scope, "--lesson", id);
    expect(selected.meter.calls).toBe(0);
    expect(selected.status).toBe("pending");
    expect(selected.plan.memory.selection).toEqual({ id, generation: revised.generation });
    expect(selected.plan.writable).toEqual(off.plan.writable);
    expect(JSON.stringify(selected)).not.toMatch(privateText);
    deny("approve", "selected", "--send-task");
    const inspected = run("inspect", "selected");
    expect(inspected.grant).toBeNull();
    expect(JSON.stringify(inspected)).not.toMatch(privateText);
    expect(readFileSync(join(home, "selected", "state.sqlite"), "latin1")).not.toMatch(privateText);
    run("approve", "selected", "--send-task-with-memory");

    // Losing an intermediate attempt must suspend reuse even if the final build passes.
    const path = join(home, "first", outcome.builds[1].attemptId, "evidence", "trim.json");
    const saved = readFileSync(path);
    writeFileSync(path, "{}");
    expect(run("inspect", "first").status).toBe("pending");
    expect(suggest()).toEqual([]);
    deny("memory", "inspect", id);
    deny("memory", "restore", corrected);
    deny(...task("drift"), ...scope, "--lesson", id);
    writeFileSync(path, saved);
    expect(suggest()).toMatchObject([{ id }]);

    run(...task("concurrent"), ...scope, "--lesson", id);
    run("approve", "concurrent", "--send-task-with-memory");
    blockedPlanning("concurrent", /Lesson unavailable/, id);
    blockedPlanning("selected", /Lesson unavailable/);
    run("memory", "revoke", id);
    deny("memory", "inspect", id);
    deny("memory", "restore", original);
    deny("memory", "restore", corrected);
    deny("memory", "correct", id, lesson);
    deny(...task("withdrawn"), ...scope, "--lesson", id);
    expect(suggest()).toEqual([]);
    expect(run("replay", "first")).toEqual(outcome);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
