import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The distribution and its pinned runtime dependencies are installed offline in a new prefix.
const version = readFileSync("VERSION", "utf8").trim();
const stage = mkdtempSync(join(tmpdir(), "hecue-package-check-"));
const prefix = join(stage, "consumer");
const user = join(stage, "home");
const tasks = join(stage, "tasks");
const cli = join(prefix, "node_modules/.bin/hecue");
const cache = join(stage, "cache");
const deps = join(stage, "dependencies");
const dist = resolve("dist");
const binary = "@esbuild/" + process.platform + "-" + process.arch;

function run(command, args, input) {
  return execFileSync(command, args, {
    cwd: prefix, env: { HOME: user, HECUE_HOME: tasks, PATH: process.env.PATH, TMPDIR: cache },
    timeout: 60_000, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], input,
  });
}

function npm(...args) {
  return run("npm", [
    "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier",
    "--cache", cache, "--logs-max=0", "--prefix", prefix, ...args,
  ]);
}

function uninstall() {
  npm("uninstall", "hecue", "playwright", "playwright-core", "esbuild", binary);
  assert.equal(lstatSync(cli, { throwIfNoEntry: false }), undefined);
  const remaining = readdirSync(join(prefix, "node_modules"), { recursive: true });
  assert.deepEqual(remaining.filter(name => name !== ".bin" && name !== ".package-lock.json" && name !== "@esbuild"), []);
}

try {
  mkdirSync(prefix);
  mkdirSync(user);
  mkdirSync(deps);
  mkdirSync(cache);
  // Repack only the pinned runtime dependencies to avoid touching a user's npm cache.
  const dependencies = {};
  for (const name of ["playwright", "playwright-core", "esbuild", binary]) {
    const [dep] = JSON.parse(npm("pack", resolve("node_modules", name), "--json", "--pack-destination", deps));
    assert.equal(dep.name, name);
    assert.equal(dep.version, name.includes("esbuild") ? "0.27.4" : "1.61.1");
    dependencies[name] = "file:" + join(deps, dep.filename);
  }
  const [archive] = JSON.parse(npm("pack", dist, "--json", "--pack-destination", stage));
  const tarball = "hecue-" + version + ".tgz";
  assert.equal(archive.filename, tarball);
  assert.deepEqual(archive.files.map(file => file.path).sort(), [
    "LICENSE", "README.md", "VERSION", "package.json", "cli.mjs", "writer.mjs", "sdk.mjs", "sdk.d.mts",
    "examples/web/poster/index.html", "examples/web/settings/index.html",
  ].sort(), "Unexpected archive contents");

  function install() {
    writeFileSync(join(prefix, "package.json"), JSON.stringify({
      name: "local-consumer", private: true, dependencies: { ...dependencies, hecue: "file:" + join(stage, tarball) },
    }));
    npm("install", "--omit=optional");
  }
  install();
  const metadata = JSON.parse(readFileSync(join(prefix, "node_modules/hecue/package.json"), "utf8"));
  assert.deepEqual(metadata.dependencies, { playwright: "1.61.1", esbuild: "0.27.4" });
  assert.equal(metadata.private, true);
  run(cli, ["plan", "poster", "my-task"]);
  const initial = JSON.parse(run(cli, ["inspect", "my-task"]));
  assert.equal(initial.taskId, "my-task");
  assert.equal(initial.phase, "planning");
  assert.deepEqual(initial.builds, []);
  const database = join(tasks, "my-task/state.sqlite");
  assert.ok(lstatSync(database).isFile());
  assert.deepEqual(readdirSync(tasks), ["my-task"]);
  assert.deepEqual(readFileSync(join(tasks, "my-task/input/index.html")), readFileSync("examples/web/poster/index.html"));
  const schema = JSON.parse(run(cli, ["schema"]));
  assert.ok(schema.required.includes("checks"));
  const docs = readFileSync(join(prefix, "node_modules/hecue/README.md"), "utf8");
  const [spec, web, service] = [...docs.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));
  const project = join(stage, "titles");
  const recipe = join(project, "outcome.json");
  mkdirSync(join(project, "bin"), { recursive: true });
  mkdirSync(join(project, "lib"));
  writeFileSync(join(project, "bin/title.mjs"), 'import title from "../lib/title.mjs"; console.log(title(process.argv[2]));');
  writeFileSync(join(project, "lib/title.mjs"), "export default input => input.trim();");
  writeFileSync(join(project, "index.html"), "<input id=title><button id=save>Save</button>");
  const goal = "Trim titles and collapse repeated whitespace in the CLI. Preserve spelling and case.";
  const map = JSON.parse(run(cli, ["scan", project, goal]));
  assert.deepEqual(map.files, spec.files);
  const requestTask = JSON.parse(run(cli, ["task", "normalize", project, goal, "codex", "4"]));
  assert.equal(requestTask.plan.intent.stage, "mapped");
  assert.equal(requestTask.meter.calls, 0);
  assert.deepEqual(requestTask.plan.project.share, spec.files);
  writeFileSync(join(project, service.entry), "console.log('Schema check only.');");
  writeFileSync(recipe, JSON.stringify({ ...spec, files: [...spec.files, web.entry, service.entry],
    checks: [...spec.checks, web, service] }));
  const planned = JSON.parse(run(cli, ["project", "titles", project, recipe]));
  assert.equal(planned.mode, "project");
  assert.equal(planned.plan.project.checks.length, 4);
  assert.equal(existsSync(join(tasks, "titles/input/outcome.json")), false);
  rmSync(project, { recursive: true });

  // Reinstall over the same data directory. A fresh process must replay the installed worker's journal.
  uninstall();
  assert.ok(existsSync(database));
  install();
  const replay = () => JSON.parse(run(cli, ["replay", "my-task"]));
  assert.deepEqual(JSON.parse(run(cli, ["replay", "titles"])), planned);
  assert.deepEqual(JSON.parse(run(cli, ["replay", "normalize"])), requestTask);
  assert.deepEqual(replay(), initial);
  assert.deepEqual(replay(), initial);
  run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import { readReport } from "hecue/sdk";
    const report = JSON.parse(readFileSync(0, "utf8"));
    const summary = readReport(report);
    assert.equal(summary.taskId, "my-task");
    assert.throws(() => { summary.phase = "finished" }, TypeError);
    assert.throws(() => readReport({ ...report, protocolVersion: 2 }), /protocol/);
  `], JSON.stringify(initial));

  // Execute the documented reader from the installed archive, outside the checkout.
  const section = docs.split("## Read a report with the SDK")[1];
  const example = section?.match(/```js\n([\s\S]*?)\n```/)?.[1];
  assert.ok(example, "The packaged README needs a runnable report reader");
  const program = join(prefix, "read-result.mjs");
  const input = join(prefix, "report.json");
  writeFileSync(program, example);
  writeFileSync(input, JSON.stringify(initial));
  assert.equal(run(process.execPath, [program, input]).trim(), "my-task planning pending");
  writeFileSync(input, JSON.stringify({ ...initial, protocolVersion: 2 }));
  assert.throws(() => run(process.execPath, [program, input]), error =>
    error.status === 1 && !error.stdout && /Unsupported report protocol version/.test(error.stderr));
  rmSync(input);
  rmSync(program);

  uninstall();
  rmSync(tasks, { recursive: true });
  assert.deepEqual(readdirSync(user), []);
  assert.deepEqual(readdirSync(prefix).sort(), ["node_modules", "package-lock.json", "package.json"]);
  assert.deepEqual(readdirSync(stage).sort(), ["cache", "consumer", "dependencies", "home", tarball].sort());
} finally {
  rmSync(stage, { recursive: true, force: true });
}
assert.equal(existsSync(stage), false);
console.log("Verified the private Hecue " + version + " archive, offline reinstall, two replays, SDK and cleanup.");
