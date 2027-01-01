import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkLifecycle } from "./check-lifecycle.mjs";

// The distribution and its pinned runtime dependencies are installed offline in a new prefix.
const version = readFileSync("VERSION", "utf8").trim();
const stage = mkdtempSync(join(tmpdir(), "hecue-package-check-"));
const prefix = join(stage, "consumer");
const installed = join(prefix, "node_modules/hecue");
const user = join(stage, "home");
const tasks = join(stage, "tasks");
const cli = join(prefix, "node_modules/.bin/hecue");
const cache = join(stage, "cache");
const deps = join(stage, "dependencies");
const dist = resolve("dist");
const binary = "@esbuild/" + process.platform + "-" + process.arch;
const skillFiles = [
  "SKILL.md", "agents/openai.yaml", "assets/appearance.html", "assets/avatar-20.png", "assets/logo-02.svg",
  "assets/logo-01.png", "assets/logo-02.png", "assets/logo-03.png", "assets/logo-04.png", "assets/logo-05.png",
];
// Check the shipped plugin against the public picker entries independently of the build list.
const actions = ["scan", "plan", "gaps", "repair", "verify", "challenge", "evidence", "deliver"];
const actionFiles = actions.flatMap(name => [
  `skills/${name}/SKILL.md`, `skills/${name}/agents/openai.yaml`, `skills/${name}/assets/icon.png`,
]);

function checkActions(plugin) {
  assert.deepEqual(readdirSync(join(plugin, "skills")).sort(), ["hecue", ...actions].sort());
  for (const file of actionFiles) {
    const path = join(plugin, file);
    assert.ok(lstatSync(path).isFile(), path);
    const expected = join("plugins/hecue", file);
    assert.deepEqual(readFileSync(path), readFileSync(expected), path);
  }
}

function checkSkill(folder) {
  for (const file of skillFiles) {
    const path = join(folder, file);
    assert.ok(lstatSync(path).isFile(), path);
    assert.deepEqual(readFileSync(path), readFileSync(join("plugins/hecue/skills/hecue", file)), path);
  }
  const config = readFileSync(join(folder, "agents/openai.yaml"), "utf8");
  for (const size of ["small", "large"]) assert.ok(config.includes(`icon_${size}: "./assets/logo-02.png"`));
}

// Verify the actual files a client would load, independent of the CLI's reported preferences.
function checkAppearance(settings, assistant, skills) {
  assert.equal(settings.personal, true);
  assert.equal(settings.assistant, assistant);
  assert.equal(settings.skills, skills);
  const icon = id => readFileSync(join("plugins/hecue/skills/hecue/assets", id === "20" ? "avatar-20.png" : `logo-${id}.png`));
  const catalog = JSON.parse(readFileSync(join(settings.marketplace, ".agents/plugins/marketplace.json"), "utf8"));
  assert.equal(catalog.name, "hecue-local");
  const plugin = join(settings.marketplace, catalog.plugins[0].source.path);
  const ui = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8")).extensions["com.openai"].interface;
  assert.equal(ui.displayName, "hecue");
  assert.deepEqual(readFileSync(join(plugin, ui.logo)), icon("02"));
  assert.deepEqual(readFileSync(join(plugin, ui.composerIcon)), icon(assistant));
  assert.equal(settings.skill, join(plugin, "skills/hecue"));
  const expected = icon(skills);
  for (const name of ["hecue", ...actions]) {
    const folder = join(plugin, "skills", name);
    const config = readFileSync(join(folder, "agents/openai.yaml"), "utf8");
    const label = name === "hecue" ? name : "hecue:" + name;
    assert.ok(config.includes(`display_name: "${label}"`));
    for (const size of ["small", "large"]) {
      const ref = config.match(new RegExp(`^  icon_${size}: "([^"]+)"$`, "m"))?.[1];
      assert.ok(ref, label);
      assert.deepEqual(readFileSync(join(folder, ref)), expected, label);
    }
  }
}

function run(command, args, input) {
  return execFileSync(command, args, {
    cwd: prefix, env: { HOME: user, HECUE_HOME: tasks, XDG_CONFIG_HOME: join(cache, "config"), PATH: process.env.PATH, TMPDIR: cache },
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

function checkTypes() {
  // Resolve the public export from an unrelated NodeNext consumer using the development compiler.
  const client = join(prefix, "consumer.mts");
  writeFileSync(client, `
    import { readReport, type ReportSummary, type BuildSummary } from "hecue/sdk";
    declare const input: unknown;
    const report = readReport(input);
    const checked: ReportSummary = report;
    const latest: ReportSummary = readReport(input, { latestOnly: true });
    // @ts-expect-error Consumers must opt in with a boolean.
    readReport(input, { latestOnly: "yes" });
    const first: BuildSummary | undefined = checked.builds[0];
    const status: "pending" | "failed" | "passed" | undefined = report.status ?? first?.status;
    // @ts-expect-error Reports are read-only.
    report.phase = "finished";
    // @ts-expect-error Consumers cannot add history.
    report.builds.push({ buildId: "new", status: "passed" });
    // @ts-expect-error Build summaries are read-only.
    if (first) first.status = "passed";
    // @ts-expect-error The SDK does not expose authorizations.
    report.grant;
  `);
  run(process.execPath, [
    resolve("node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--noUncheckedIndexedAccess",
    "--exactOptionalPropertyTypes", "--verbatimModuleSyntax", "--module", "NodeNext", "--target", "ES2024", client,
  ]);
  rmSync(client);
}

try {
  mkdirSync(prefix);
  mkdirSync(user);
  mkdirSync(deps);
  mkdirSync(cache);
  // Repack only the pinned runtime dependencies to avoid touching a user's npm cache.
  const dependencies = {};
  const dependencyArchives = [];
  for (const name of ["playwright", "playwright-core", "esbuild", binary]) {
    const [dep] = JSON.parse(npm("pack", resolve("node_modules", name), "--json", "--pack-destination", deps));
    assert.equal(dep.name, name);
    assert.equal(dep.version, name.includes("esbuild") ? "0.27.4" : "1.61.1");
    const path = join(deps, dep.filename);
    dependencyArchives.push(path);
    dependencies[name] = "file:" + path;
  }
  const [archive] = JSON.parse(npm("pack", dist, "--json", "--pack-destination", prefix));
  const tarball = "hecue-" + version + ".tgz";
  assert.equal(archive.filename, tarball);
  assert.equal(archive.name, "hecue");
  assert.equal(archive.version, version);
  assert.deepEqual(archive.files.map(file => file.path).sort(), [
    "LICENSE", "README.md", "VERSION", "package.json", "cli.mjs", "writer.mjs", "sdk.mjs", "sdk.d.mts",
    "examples/web/poster/index.html", "examples/web/settings/index.html",
    "docs/installation.md", "docs/allocation.md", "docs/cost.md",
    ".agents/plugins/marketplace.json", "plugins/hecue/plugin.json",
    ...skillFiles.map(file => "plugins/hecue/skills/hecue/" + file),
    ...actionFiles.map(file => "plugins/hecue/" + file),
  ].sort(), "Unexpected archive contents");
  checkLifecycle({ archive: join(prefix, tarball), dependencies: dependencyArchives });

  function install() {
    writeFileSync(join(prefix, "package.json"), JSON.stringify({
      name: "local-consumer", private: true, dependencies,
    }));
    npm("install", "--omit=optional", "./" + tarball);
    for (const { path } of archive.files) {
      assert.ok(lstatSync(join(installed, path)).isFile(), path);
      assert.deepEqual(readFileSync(join(installed, path)), readFileSync(join(dist, path)), path);
    }
  }
  install();
  const catalog = JSON.parse(readFileSync(join(installed, ".agents/plugins/marketplace.json"), "utf8"));
  const [entry] = catalog.plugins;
  assert.equal(entry.name, "hecue");
  assert.equal(entry.source.path, "./plugins/hecue");
  const plugin = join(installed, entry.source.path);
  const descriptor = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8"));
  assert.equal(descriptor.name, entry.name);
  assert.equal(descriptor.version, version);
  const ui = descriptor.extensions["com.openai"].interface;
  assert.equal(ui.displayName, entry.name);
  assert.equal(ui.logo, "./skills/hecue/assets/logo-02.png");
  assert.equal(ui.composerIcon, ui.logo);
  assert.equal(catalog.interface.displayName, catalog.name);
  checkSkill(join(plugin, "skills", entry.name));
  checkActions(plugin);
  const skillDirs = [".agents", ".cursor", ".claude", ".github"];
  for (const dir of skillDirs) assert.ok(!existsSync(join(prefix, dir)), dir);
  const help = run(cli, ["--help"]);
  for (const selector of ["$hecue", "@hecue", "/hecue", "$hecue:", "dispatch ID", "appearance", "complete ID", "blind seal", "experience start"]) assert.ok(help.includes(selector));
  assert.ok(help.includes("./node_modules/.bin/hecue plan poster my-task"));
  assert.ok(help.includes("./node_modules/.bin/hecue dispatch my-task"));
  assert.doesNotMatch(help, /node tools\//);
  const menu = JSON.parse(run(cli, ["actions"]));
  assert.deepEqual(menu.map(item => item.selector), actions.map(name => "$hecue:" + name));
  const selected = JSON.parse(run(cli, ["route", prefix, "$hecue:evidence Show the latest result."]));
  assert.equal(selected.action, "evidence");
  assert.equal(selected.request, "Show the latest result.");
  const request = "Keep src/SomeFile.ts and Task-ID unchanged.";
  const route = (...args) => JSON.parse(run(cli, ["route", prefix, ...args]));
  const automatic = route("@hecue " + request);
  assert.equal(automatic.request, request);
  assert.equal(automatic.action, "auto");
  for (const token of ["@HECUE", "$HeCue", "/hEcUe", "[@Hecue](plugin://hecue@hecue-local)"]) {
    assert.deepEqual(route(token + " " + request), automatic);
  }
  assert.deepEqual(route("$HECuE:PlAn " + request), route(request, "--action", "pLaN"));
  assert.equal(route("$HECUE:PlAn " + request, "--action", "REPAIR").kind, "conflict");
  const appearance = (...args) => JSON.parse(run(cli, ["appearance", ...args]));
  const initialIcons = appearance();
  assert.equal(initialIcons.personal, false);
  assert.equal(initialIcons.assistant, "02");
  assert.equal(initialIcons.skills, "02");
  assert.equal(existsSync(join(cache, "config")), false);
  checkAppearance(appearance("--skills", "20"), "02", "20");
  checkAppearance(appearance("05"), "05", "05");
  checkAppearance(appearance("--assistant", "01", "--skills", "03"), "01", "03");
  const savedIcons = appearance("--assistant", "20");
  checkAppearance(savedIcons, "20", "03");
  checkActions(plugin);
  checkSkill(join(plugin, "skills/hecue"));
  assert.deepEqual(JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8")), descriptor);
  assert.equal(existsSync(tasks), false);
  const metadata = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.deepEqual(metadata.dependencies, { playwright: "1.61.1", esbuild: "0.27.4" });
  assert.equal(metadata.private, true);
  assert.equal(metadata.engines.node, ">=24 <25");
  assert.deepEqual(metadata.exports, { "./sdk": { types: "./sdk.d.mts", import: "./sdk.mjs" } });
  const docs = readFileSync(join(installed, "README.md"), "utf8");
  for (const guide of ["installation", "allocation", "cost"]) {
    assert.ok(docs.includes("](docs/" + guide + ".md)"), "Missing installed guide " + guide);
  }
  const setup = docs.split("## Choose Hecue in chat")[1]?.match(/```sh\n([\s\S]*?)\n```/)?.[1];
  assert.ok(setup, "Expected project skill setup in installed README");
  for (const dir of skillDirs) {
    assert.ok(docs.includes("`" + dir + "/skills`"), dir);
    const args = ["-eu", "-c", setup.replace("skills=.agents/", "skills=" + dir + "/")];
    run("/bin/sh", args);
    assert.deepEqual(readdirSync(join(prefix, dir, "skills")), ["hecue"]);
    const folder = join(prefix, dir, "skills/hecue");
    checkSkill(folder);
    const local = join(folder, "SKILL.md");
    writeFileSync(local, "customized");
    assert.throws(() => run("/bin/sh", args));
    assert.equal(readFileSync(local, "utf8"), "customized");
    rmSync(join(prefix, dir), { recursive: true });
  }
  assert.ok(docs.includes("npm install --ignore-scripts --no-audit --no-fund ./" + tarball));
  assert.doesNotMatch(docs, /\{\{VERSION\}\}|node tools\//);
  const start = docs.split("## Quick start")[1]?.match(/```sh\n([\s\S]*?)\n```/)?.[1];
  assert.ok(start, "The installed README needs an offline quick start");
  const output = run("/bin/sh", ["-eu", "-c", start]);
  assert.equal(output.split("\n")[0], version);
  assert.match(output, /my-task · PENDING/);
  assert.match(output, /"comparison": "unmeasured"/);
  assert.match(output, /"reason": "approval"/);
  const initial = JSON.parse(readFileSync(join(prefix, "report.json"), "utf8"));
  assert.equal(initial.taskId, "my-task");
  assert.equal(initial.phase, "planning");
  assert.equal(initial.status, "pending");
  assert.deepEqual(initial.builds, []);
  const preview = JSON.parse(run(cli, ["dispatch", "my-task"]));
  assert.equal(preview.effect, "preview");
  assert.equal(preview.decision.reason, "approval");
  assert.deepEqual(preview.criteria.map(c => c.id), ["F1", "F2", "U1", "V1"]);
  assert.deepEqual(preview.attempts, []);
  assert.deepEqual(preview.scope.shared, []);
  assert.equal(preview.digest, initial.digest);
  assert.throws(() => run(cli, ["plan", "poster", "my-task"]), error =>
    error.status === 1 && /already in use.*\.\/node_modules\/\.bin\/hecue show my-task.*fresh ID/.test(error.stderr));
  assert.deepEqual(JSON.parse(run(cli, ["inspect", "my-task"])), initial);
  const database = join(tasks, "my-task/state.sqlite");
  assert.ok(lstatSync(database).isFile());
  assert.deepEqual(readdirSync(tasks), ["my-task"]);
  const funds = readFileSync(join(installed, "docs/allocation.md"), "utf8");
  const sample = funds.match(/```json\n([\s\S]*?)\n```/)?.[1];
  const commands = funds.match(/```sh\n([\s\S]*?)\n```/)?.[1];
  assert.ok(sample && commands, "The allocation guide needs a runnable example");
  writeFileSync(join(prefix, "allocation.json"), sample);
  const balance = run("/bin/sh", ["-eu", "-c", commands]);
  assert.match(balance, /90000 remaining/);
  const previewCosts = run(cli, ["cost", "template", "budget-example"]);
  writeFileSync(join(prefix, "preview-costs.json"), previewCosts);
  assert.throws(() => run(cli, ["cost", "preview-costs.json", "--check"]), error =>
    error.status === 2 && JSON.parse(error.stdout).status === "pending");
  rmSync(join(prefix, "preview-costs.json"));
  rmSync(join(prefix, "allocation.json"));
  assert.deepEqual(readFileSync(join(tasks, "my-task/input/index.html")), readFileSync("examples/web/poster/index.html"));
  const schema = JSON.parse(run(cli, ["schema"]));
  assert.ok(schema.required.includes("checks"));
  for (const name of ["select", "probeClick"]) assert.ok(JSON.stringify(schema).includes('"' + name + '"'));
  assert.equal(JSON.parse(run(cli, ["experience", "template"])).mode, "rehearsal");
  const sourceDocs = readFileSync("README.md", "utf8");
  const samples = [...sourceDocs.matchAll(/```json\n([\s\S]*?)\n```/g)].map(match => JSON.parse(match[1]));
  const spec = samples.find(sample => sample.projectId && Array.isArray(sample.checks));
  const checks = samples.filter(sample => sample.kind);
  assert.ok(spec && checks.some(c => c.kind === "web" && !c.download) && checks.some(c => c.kind === "web" && c.download));
  assert.ok(checks.some(c => c.kind === "service" && !c.ui) && checks.some(c => c.kind === "service" && c.ui));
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
  assert.deepEqual(map.workspace.blockers, []);
  const requestTask = JSON.parse(run(cli, ["task", "normalize", project, goal, "codex", "4"]));
  assert.equal(requestTask.plan.intent.stage, "mapped");
  assert.equal(requestTask.meter.calls, 0);
  assert.deepEqual(requestTask.plan.project.share, spec.files);
  // A page can appear in multiple checks. Keep the schema exercise independent
  // of the order of the snippets and select each shared entry only once.
  const files = new Set(spec.files);
  for (const check of checks) {
    if (check.kind === "service") writeFileSync(join(project, check.entry), "console.log('Schema check only.');");
    files.add(check.entry);
    if (check.ui) {
      writeFileSync(join(project, check.ui.entry), "<p>Schema check only.</p>");
      files.add(check.ui.entry);
    }
  }
  writeFileSync(recipe, JSON.stringify({ ...spec, files: [...files], checks: [...spec.checks, ...checks] }));
  const planned = JSON.parse(run(cli, ["project", "titles", project, recipe]));
  assert.equal(planned.mode, "project");
  assert.deepEqual(planned.plan.project.checks, [...spec.checks, ...checks]);
  assert.equal(existsSync(join(tasks, "titles/input/outcome.json")), false);
  rmSync(project, { recursive: true });

  // Reinstall over the same data directory. A fresh process must replay the installed worker's journal.
  uninstall();
  assert.ok(existsSync(database));
  install();
  const restoredIcons = appearance();
  assert.equal(restoredIcons.marketplace, savedIcons.marketplace);
  checkAppearance(restoredIcons, "20", "03");
  checkAppearance(appearance("sync"), "20", "03");
  checkAppearance(appearance("reset"), "02", "02");
  const replay = () => JSON.parse(run(cli, ["replay", "my-task"]));
  assert.deepEqual(JSON.parse(run(cli, ["replay", "titles"])), planned);
  assert.deepEqual(JSON.parse(run(cli, ["replay", "normalize"])), requestTask);
  assert.deepEqual(replay(), initial);
  assert.deepEqual(replay(), initial);
  checkTypes();
  run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import * as sdk from "hecue/sdk";
    assert.deepEqual(Object.keys(sdk), ["readReport"]);
    const { readReport } = sdk;
    const report = JSON.parse(readFileSync(0, "utf8"));
    const summary = readReport(report);
    assert.equal(summary.taskId, "my-task");
    assert.throws(() => { summary.phase = "finished" }, TypeError);
    assert.throws(() => readReport({ ...report, protocolVersion: 2 }), /protocol/);
    const history = {
      protocolVersion: 1, mode: "project", taskId: "titles", phase: "canceled", status: "pending",
      builds: [{ buildId: "original", status: "failed" }, { buildId: "candidate", status: "passed" }],
    };
    const original = structuredClone(history);
    original.grant = { model: true };
    original.releaseApproved = true;
    original.builds[1].evidence = ["private"];
    const before = structuredClone(original);
    const result = readReport(original);
    assert.deepEqual(result, history);
    assert.deepEqual(readReport(original, { latestOnly: false }), history);
    const latest = readReport(original, { latestOnly: true });
    assert.deepEqual(latest, { ...history, builds: [history.builds[1]] });
    assert.ok(Object.isFrozen(latest) && Object.isFrozen(latest.builds) && Object.isFrozen(latest.builds[0]));
    assert.deepEqual(readReport(report, { latestOnly: true }), summary);
    const historical = { ...history, phase: "review" };
    delete historical.status;
    assert.deepEqual(readReport(historical, { latestOnly: true }), { ...historical, builds: [history.builds[1]] });
    assert.throws(() => readReport({ ...history, builds: [null, history.builds[1]] }, { latestOnly: true }), /record/);
    assert.throws(() => readReport(original, { latestOnly: "yes" }), /latestOnly/);
    assert.deepEqual(original, before);
    assert.ok(Object.isFrozen(result) && Object.isFrozen(result.builds) && result.builds.every(Object.isFrozen));
    original.builds[1].status = "failed";
    assert.equal(result.builds[1].status, "passed");
    assert.equal(latest.builds[0].status, "passed");
  `], JSON.stringify(initial));

  // Execute the documented reader from the installed archive, outside the checkout.
  const examples = [docs, sourceDocs].map(guide =>
    guide.split("## Read a report with the SDK")[1]?.match(/```js\n([\s\S]*?)\n```/)?.[1]);
  assert.ok(examples.every(Boolean), "Each README needs a runnable report reader");
  const program = join(prefix, "read-result.mjs");
  const input = join(prefix, "report.json");
  for (const example of new Set(examples)) {
    writeFileSync(program, example);
    writeFileSync(input, JSON.stringify(initial));
    assert.equal(run(process.execPath, [program, input]).trim(), "my-task planning pending");
    writeFileSync(input, JSON.stringify({ ...initial, protocolVersion: 2 }));
    assert.throws(() => run(process.execPath, [program, input]), error =>
      error.status === 1 && !error.stdout && /Unsupported report protocol version/.test(error.stderr));
  }
  rmSync(input);
  rmSync(program);

  uninstall();
  rmSync(join(prefix, tarball));
  rmSync(tasks, { recursive: true });
  assert.deepEqual(readdirSync(user), []);
  assert.deepEqual(readdirSync(prefix).sort(), ["node_modules", "package-lock.json", "package.json"]);
  assert.deepEqual(readdirSync(stage).sort(), ["cache", "consumer", "dependencies", "home"]);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
assert.equal(existsSync(stage), false);
console.log("Verified Hecue " + version + " install, upgrade, rollback, uninstall, preferences, offline quick start, reinstall, replay, TypeScript SDK and cleanup.");
