import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { appearance } from "../tools/appearance.ts";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hecue-icons-"));
  const config = join(home, "config");
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = config;
  t.after(() => {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  const run = (...args: string[]) => {
    const result = appearance(args);
    assert.ok(!(result instanceof Promise));
    return result;
  };
  return { home, config, run };
}

test("reading defaults is passive and CLI sync creates only a personal client copy", t => {
  const { home, config, run } = fixture(t);
  const initial = run();
  assert.equal(initial.personal, false);
  assert.equal(initial.assistant, "20");
  assert.equal(initial.skills, "02");
  assert.equal(existsSync(config), false);
  const cli = (...args: string[]) => JSON.parse(execFileSync(process.execPath,
    [resolve("tools/cli.ts"), "appearance", ...args], {
      cwd: home, encoding: "utf8", timeout: 15000,
      env: { ...process.env, HOME: home, CODEX_HOME: join(home, "profile"), HECUE_HOME: join(home, "tasks") },
    }));
  const synced = cli("sync");
  assert.equal(synced.personal, true);
  assert.equal(synced.marketplace, join(config, "hecue/appearance"));
  assert.deepEqual(run(), synced);
  const assistant = run("--assistant", "03");
  assert.equal(assistant.skills, "02");
  const split = run("--skills", "20");
  assert.deepEqual(split, { ...synced, assistant: "03", skills: "20" });
  assert.deepEqual(cli(), split);
  assert.deepEqual(run("reset"), synced);
  assert.deepEqual(run(), synced);
  assert.deepEqual(readdirSync(home), ["config"]);
});

test("invalid choices and duplicate settings leave no partial preferences", t => {
  const { config, run } = fixture(t);
  const invalid = [
    ["2"], ["06"], ["01", "02"], ["--skills"], ["--assistant", "01", "--skills", "00"],
    ["--skills", "01", "--skills", "02"], ["--assistant", "20", "--assistant", "20"],
  ];
  for (const args of invalid) assert.throws(() => run(...args), /Usage/);
  assert.equal(existsSync(config), false);
  const saved = run("05");
  for (const args of invalid) assert.throws(() => run(...args), /Usage/);
  assert.deepEqual(run(), saved);
});

test("sync refreshes managed skills on upgrade and a failed rebuild leaves the last good copy usable", async t => {
  const { home, config, run } = fixture(t);
  const saved = run("--assistant", "05", "--skills", "03");
  const upgrade = join(home, "upgrade");
  for (const file of ["tools/appearance.ts", "tools/actions.ts", "plugins/hecue", ".agents/plugins"]) {
    cpSync(file, join(upgrade, file), { recursive: true });
  }
  const { appearance: update } = await import(pathToFileURL(join(upgrade, "tools/appearance.ts")).href);
  const guide = "plugins/hecue/skills/verify/SKILL.md";
  writeFileSync(join(upgrade, guide), "Updated verification guide");
  assert.deepEqual(update(["sync"]), saved);
  const active = join(saved.marketplace, guide);
  assert.equal(readFileSync(active, "utf8"), "Updated verification guide");
  rmSync(join(upgrade, guide));
  assert.throws(() => update(["04"]), /ENOENT/);
  assert.equal(readFileSync(active, "utf8"), "Updated verification guide");
  assert.deepEqual(run(), saved);
  assert.deepEqual(readdirSync(join(config, "hecue")), ["appearance"]);
  assert.deepEqual(run("sync"), saved);
  assert.deepEqual(readFileSync(active), readFileSync(guide));
});

test("Finder metadata leaves the copy usable but mismatched preferences are never reported as active", t => {
  const { run } = fixture(t);
  const saved = run("03");
  writeFileSync(join(saved.skill, ".DS_Store"), "view");
  assert.deepEqual(run("sync"), saved);
  const marker = join(saved.marketplace, ".hecue-appearance.json");
  const state = JSON.parse(readFileSync(marker, "utf8"));
  state.choices.skills = "05";
  writeFileSync(marker, JSON.stringify(state));
  assert.throws(() => run(), /changed/);
  assert.throws(() => run("reset"), /changed/);
});

test("saving never replaces personal edits or follows a linked skill directory", t => {
  const { home, run } = fixture(t);
  const saved = run("01");
  const folder = join(saved.marketplace, "plugins/hecue/skills/scan/assets");
  renameSync(folder, join(home, "original"));
  const target = join(home, "external");
  mkdirSync(target);
  symlinkSync(target, folder, "dir");
  assert.throws(() => run("sync"), /link/);
  assert.deepEqual(readdirSync(target), []);
  rmSync(folder);
  renameSync(join(home, "original"), folder);
  assert.deepEqual(run(), saved);
  const guide = join(saved.skill, "SKILL.md");
  writeFileSync(guide, "Custom workflow");
  assert.throws(() => run("reset"), /changed/);
  assert.equal(readFileSync(guide, "utf8"), "Custom workflow");
});
