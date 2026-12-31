import assert from "node:assert/strict";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ProjectBuild } from "@hecue/contracts";
import { manifest } from "../tools/host/workspace.ts";
import { buildProject, buildVersion, judgeBuild } from "../tools/project/build.ts";
import { sha } from "../tools/runtime/evidence.ts";

const server: ProjectBuild = { entry: "src/main.ts", output: "dist/main.cjs", platform: "node", format: "cjs" };
const browser: ProjectBuild = { entry: "src/main.ts", output: "public/site.js", platform: "browser", format: "iife" };
function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "hecue-compile-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const source = join(base, "input"), output = join(base, "app");
  const signal = new AbortController().signal;
  function file(path: string, content: string) {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), content);
    return path;
  }
  return { source, output, signal, file };
}

test("a TypeScript build has reproducible bytes, handles Node builtins and includes only selected files", async t => {
  const { source, output, file, signal } = fixture(t);
  file("tsconfig.json", "this invalid configuration must never be loaded");
  file("unselected.txt", "not selected");
  const selected = [
    file("src/main.ts", 'import { DatabaseSync } from "node:sqlite"; import value from "../lib/price.js"; console.log(DatabaseSync, value);'),
    file("lib/price.ts", 'import json from "./data.json"; const value: number = json.cost; export default value;'),
    file("lib/data.json", '{"cost":42}'),
    file("package.json", '{"scripts":{"build":"exit 1"}}'),
  ];
  const before = manifest(source);
  const first = await buildProject(server, source, selected, output, signal);
  assert.equal(judgeBuild(server, first), true);
  assert.equal(first.version, "0.27.4");
  assert.equal(first.version, buildVersion);
  const bundle = readFileSync(join(output, server.output));
  assert.equal(sha(bundle), first.sha256);
  assert.match(bundle.toString(), /node:sqlite/);
  assert.match(bundle.toString(), /42/);
  assert.equal(existsSync(join(output, "unselected.txt")), false);
  assert.equal(existsSync(join(output, "tsconfig.json")), false);
  assert.equal(manifest(source), before);
  assert.deepEqual(await buildProject(server, source, [...selected].reverse(), output + "-again", signal), first);
  assert.equal(manifest(output + "-again"), manifest(output));
  await assert.rejects(buildProject(server, source, selected, output, signal), /new destination/);
});

test("browser bundling resolves nested modules and preserves static assets without running application code", async t => {
  const { source, output, file, signal } = fixture(t);
  const files = [
    file("src/main.ts", 'import {name} from "./models"; document.title = name;'),
    file("src/models/index.ts", 'export const name: string = "Ledger";'),
    file("index.html", '<script src="./public/site.js"></script>'),
    file("style.css", "body{color:green}"),
  ];
  const reading = await buildProject(browser, source, files, output, signal);
  assert.equal(judgeBuild(browser, reading), true);
  const content = readFileSync(join(output, browser.output), "utf8");
  assert.match(content, /Ledger/);
  assert.doesNotMatch(content, /eval\(|new Function\(/);
  assert.equal(readFileSync(join(output, "index.html"), "utf8"), readFileSync(join(source, "index.html"), "utf8"));
  assert.equal(readFileSync(join(output, "style.css"), "utf8"), "body{color:green}");
  for (const change of [{ ok: false }, { version: "next" }, { output: "a.js" }, { sha256: null }, { ok: 1 },
    { errors: ["compile error"] }, { extra: "field" }]) {
    assert.throws(() => judgeBuild(browser, { ...reading, ...change }), /reading/);
  }
});

test("syntax and resolution failures are stable build evidence and leave no executable output", async t => {
  const { source, output, file, signal } = fixture(t);
  file("src/private.ts", 'export const value = "unused";');
  for (const script of ["const a: string =", 'import "./private.ts";', 'import "esbuild";', 'import "node:fs";',
    'import "../../unselected";', 'import "/unselected";', 'import "https://example.invalid/";']) {
    const files = [file(browser.entry, script)];
    const first = await buildProject(browser, source, files, output, signal);
    assert.equal(judgeBuild(browser, first), false, script);
    assert.equal(first.sha256, null);
    assert.ok(first.errors.length);
    assert.doesNotMatch(first.errors.join(" "), /hecue-compile-|hecue-build-/);
    assert.equal(existsSync(output), false);
    assert.deepEqual(await buildProject(browser, source, files, output, signal), first);
    assert.throws(() => judgeBuild(browser, { ...first, errors: [] }), /reading/);
  }
});

test("computed imports fail before filesystem resolution, while literal imports in ESM work", async t => {
  const { source, output, file, signal } = fixture(t);
  const esm: ProjectBuild = { ...server, output: "built.mjs", format: "esm" };
  const files = [file(esm.entry, 'import "./dynamic.js"'), file("src/note.js", 'export const value = 7;'), "src/dynamic.js"];
  for (const text of ['const name = "esbuild"; require(name);', 'try { require("./" + name + ".js") } catch {}',
    'await import(`./${name}.mjs`);', 'import /* comment */ ("./" + name + ".ts");']) {
    file("src/dynamic.js", text);
    const reading = await buildProject(esm, source, files, output, signal);
    assert.equal(judgeBuild(esm, reading), false);
    assert.match(reading.errors.join(" "), /not a string literal/);
    assert.equal(existsSync(output), false);
  }
  file("src/dynamic.js", 'console.log((await import("./note.js")).value)');
  assert.equal(judgeBuild(esm, await buildProject(esm, source, files, output, signal)), true);
  file(esm.entry, "export type Pending = { count: number };");
  const empty = await buildProject(esm, source, files, output + "-empty", signal);
  assert.equal(judgeBuild(esm, empty), false);
  assert.equal(existsSync(output + "-empty"), false);
});

test("invalid scope, canceled work and output conflicts stop before publishing a bundle", async t => {
  const { source, output, file, signal } = fixture(t);
  const files = [file(server.entry, 'console.log("ok")'), file("lib/index.js", 'export default 0;')];
  for (const path of ["../unsafe.js", "foo//bad.js", "/absolute.js", ".hidden.js", "lib/index.js", "LIB/index.js",
    "node_modules/here.js", "lib/index.js/code.js", "src\\bad.js", "a.mjs"]) {
    await assert.rejects(buildProject({ ...server, output: path }, source, files, output, signal), /output/);
    assert.equal(existsSync(output), false);
  }
  await assert.rejects(buildProject(server, source, files, join(source, "copy"), signal), /overlap/);
  await assert.rejects(buildProject(server, source, files, output, AbortSignal.abort()), /abort/i);
  symlinkSync(join(source, server.entry), join(source, "link.ts"));
  await assert.rejects(buildProject(server, source, [...files, "link.ts"], output, signal), /link/);
  assert.equal(existsSync(output), false);
});
