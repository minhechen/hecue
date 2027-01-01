import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { actionNames } from "../tools/actions.ts";

test("candidate receipt binds new sources and the exact archive while excluding local material", t => {
  const cwd = mkdtempSync(join(tmpdir(), "hecue-receipt-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (name: string, value: string) => {
    mkdirSync(join(cwd, dirname(name)), { recursive: true });
    writeFileSync(join(cwd, name), value);
  };
  const script = JSON.stringify(pathToFileURL(resolve("tools/candidate.mjs")).href);
  const run = (statement: string) => spawnSync(process.execPath, ["--input-type=module", "--eval",
    `import { snapshotInputs, snapshotEvidence, recordBuild, checkArchive } from ${script}; ${statement}`], { cwd, encoding: "utf8" });
  const files = ["LICENSE", "README.md", "VERSION", "cli.mjs", "examples/web/poster/index.html",
    "docs/installation.md", "docs/allocation.md", "docs/cost.md",
    "examples/web/settings/index.html", "package.json", "sdk.d.mts", "sdk.mjs", "writer.mjs",
    ".agents/plugins/marketplace.json", "plugins/hecue/plugin.json",
    ...["hecue", ...actionNames].flatMap(name => [
      `plugins/hecue/skills/${name}/SKILL.md`, `plugins/hecue/skills/${name}/agents/openai.yaml`,
    ]),
    ...actionNames.map(name => `plugins/hecue/skills/${name}/assets/icon.png`),
    ...["appearance.html", "avatar-20.png", "logo-02.svg", "logo-01.png", "logo-02.png", "logo-03.png", "logo-04.png", "logo-05.png"]
      .map(file => "plugins/hecue/skills/hecue/assets/" + file),
  ];
  for (const prefix of ["dist", "package"]) {
    for (const file of files) write(prefix + "/" + file, file);
    chmodSync(join(cwd, prefix, "cli.mjs"), 0o755);
  }
  const archive = () => execFileSync("tar", ["-czf", "test.tgz", ...files.map(name => "package/" + name)], { cwd });
  archive();
  write("tools/sample.ts", "original");
  const built = run("recordBuild(snapshotInputs())");
  assert.equal(built.status, 0, built.stderr);
  write(".local/private.md", "private material");
  write("tools/.env", "local configuration");
  write("tools/key.pem", "local configuration");
  const verify = () => run('checkArchive("test.tgz")');
  const initial = verify();
  assert.equal(initial.status, 0, initial.stderr);
  assert.ok(!readFileSync(join(cwd, "dist/.candidate.json"), "utf8").includes(cwd));
  const digest = () => run('console.log(JSON.stringify(snapshotEvidence(".local")))').stdout.trim();
  const first = digest();
  assert.equal(JSON.parse(first).files, 1);
  assert.ok(!first.includes("private.md"));
  write(".local/subdir/report.json", "evidence");
  const second = digest();
  assert.notEqual(first, second);
  write(".local/subdir/report.json", "changed");
  assert.notEqual(second, digest());
  for (const file of ["writer.mjs", "plugins/hecue/plugin.json",
    "plugins/hecue/skills/hecue/assets/avatar-20.png", "plugins/hecue/skills/verify/assets/icon.png",
    "plugins/hecue/skills/scan/SKILL.md", "plugins/hecue/skills/deliver/agents/openai.yaml"]) {
    write("package/" + file, "changed");
    archive();
    assert.ok(verify().stderr.includes("Archive differs at " + file), file);
    write("package/" + file, file);
  }
  archive();
  write("test/untracked.test.ts", "new case");
  assert.match(verify().stderr, /inputs or outputs changed/);
});
