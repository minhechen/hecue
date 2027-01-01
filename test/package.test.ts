import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { actionNames } from "../tools/actions.ts";

test("a private distribution exposes only a read-only report reader to a separate consumer", t => {
  const root = mkdtempSync(join(tmpdir(), "hecue-package-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pack = () => spawnSync(process.execPath, [resolve("tools/package.mjs")], { cwd: root, encoding: "utf8" });
  const copy = (file: string) => {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    copyFileSync(file, join(root, file));
  };
  copy("package.json");
  writeFileSync(join(root, "VERSION"), "0.0.0");
  const mismatch = pack();
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /does not match VERSION/);
  const dist = join(root, "dist");
  assert.equal(existsSync(dist), false);

  const skills = ["hecue", ...actionNames].flatMap(name => [
    `plugins/hecue/skills/${name}/SKILL.md`, `plugins/hecue/skills/${name}/agents/openai.yaml`,
  ]);
  const assets = [
    "docs/installation.md", "docs/allocation.md", "docs/cost.md",
    ...actionNames.map(name => `plugins/hecue/skills/${name}/assets/icon.png`),
    ...["appearance.html", "avatar-20.png", "logo-02.svg", "logo-01.png", "logo-02.png", "logo-03.png", "logo-04.png", "logo-05.png"]
      .map(file => "plugins/hecue/skills/hecue/assets/" + file),
  ];
  for (const file of ["VERSION", "README.md", "LICENSE", "tools/sdk.ts", "tools/runtime/writer.ts",
    ".agents/plugins/marketplace.json", "plugins/hecue/plugin.json", ...skills, ...assets,
    "examples/web/poster/index.html", "examples/web/settings/index.html"]) copy(file);
  writeFileSync(join(root, "plugins/hecue/private.md"), "excluded");
  const unlisted = "plugins/hecue/skills/unlisted/SKILL.md";
  mkdirSync(dirname(join(root, unlisted)));
  writeFileSync(join(root, unlisted), "excluded");
  const extra = ["plugins/hecue/skills/hecue/assets/draft.png", "plugins/hecue/skills/hecue/assets/selected.png",
    "plugins/hecue/skills/scan/assets/appearance.json"];
  for (const file of extra) writeFileSync(join(root, file), "excluded");
  writeFileSync(join(root, "tools/cli.ts"), 'console.log(new URL("./writer.mjs", import.meta.url).pathname)');
  writeFileSync(join(root, "examples/web/poster/local-only.txt"), "excluded");
  const result = pack();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(dist, "examples/web/poster/local-only.txt")), false);
  assert.equal(existsSync(join(dist, "plugins/hecue/private.md")), false);
  assert.equal(existsSync(join(dist, unlisted)), false);
  for (const file of extra) assert.equal(existsSync(join(dist, file)), false);
  const metadata = JSON.parse(readFileSync(join(dist, "package.json"), "utf8"));
  for (const file of [...skills, ...assets]) {
    assert.ok(metadata.files.includes(file), file);
    assert.deepEqual(readFileSync(join(dist, file)), readFileSync(file), file);
  }
  assert.equal(metadata.private, true);
  assert.deepEqual(metadata.bin, { hecue: "cli.mjs" });
  assert.deepEqual(metadata.dependencies, { playwright: "1.61.1", esbuild: "0.27.4" });
  assert.match(readFileSync(join(dist, "sdk.d.mts"), "utf8"), /function readReport/);
  const cli = spawnSync(join(dist, "cli.mjs"), [], { cwd: root, encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(existsSync(cli.stdout.trim()), true);

  const app = join(root, "consumer");
  mkdirSync(join(app, "node_modules"), { recursive: true });
  symlinkSync(dist, join(app, "node_modules", "hecue"), "dir");
  const consumer = spawnSync(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import * as sdk from "hecue/sdk";
    assert.deepEqual(Object.keys(sdk), ["readReport"]);
    const result = sdk.readReport({protocolVersion: 1, mode: "rehearsal", taskId: "task", phase: "review",
      builds: [{buildId: "id", status: "pending"}], allow: true});
    assert.equal("allow" in result, false);
    assert.throws(() => { result.builds[0].status = "passed" }, TypeError);
    assert.equal(result.builds[0].status, "pending");
  `], { cwd: app, encoding: "utf8" });
  assert.equal(consumer.status, 0, consumer.stderr);
});
