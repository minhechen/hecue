import assert from "node:assert/strict";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { discover } from "../tools/project/discover.ts";

function project(t: TestContext, files: Record<string, string | Buffer>) {
  const root = mkdtempSync(join(tmpdir(), "hecue-map-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

test("discovery resolves a nested TypeScript service and traces SQLite without executing code", t => {
  const root = project(t, {
    "src/jobs/service.ts": "import { createServer } from 'node:http'; import {save} from './lib.js'; createServer(save).listen(1)",
    "src/jobs/lib.ts": "export { save } from '../store';",
    "src/store/index.ts": "import { DatabaseSync } from 'node:sqlite'; const db = process.env.HECUE_DB; throw Error('never run')",
    "docs/index.html": "<h1>A different project</h1>",
    "other/cli.js": "console.log(process.argv)",
  });
  const result = discover(root, "Persist each job through the HTTP service in SQLite");
  assert.deepEqual(discover(root, "Persist src/store/index.ts in the database").entries, [
    { path: "src/jobs/service.ts", kind: "service" },
  ]);
  assert.deepEqual(result.entries[0], { path: "src/jobs/service.ts", kind: "service" });
  assert.deepEqual(result.files.sort(), ["src/jobs/lib.ts", "src/jobs/service.ts", "src/store/index.ts"]);
  assert.deepEqual(result.imports, [
    { from: "src/jobs/service.ts", to: "src/jobs/lib.ts" },
    { from: "src/jobs/lib.ts", to: "src/store/index.ts" },
  ]);
  assert.match(result.warnings.join(" "), /sqlite/i);
  assert.deepEqual(result.external, []);
  assert.doesNotMatch(JSON.stringify(result), /never run|\/Users|\/tmp\//);
});

test("static web discovery follows HTML, scripts, lazy imports, styles and local data", t => {
  const root = project(t, {
    "index.html": '<link rel="stylesheet" href="style/site.css"><script type="module" src="/src/app.js?v=2"></script>',
    "style/site.css": '@import "./theme.css";',
    "style/theme.css": "body { color: navy }",
    "src/app.js": "import('./calc.js'); fetch('./catalog.json')",
    "src/calc.js": "import { run } from './app.js';",
    "catalog.json": "[]",
    "server.ts": "require('node:http').createServer().listen(8888)",
  });
  const result = discover(root, "Show a catalog total in the page");
  assert.deepEqual(result.entries, [{ path: "index.html", kind: "web" }]);
  assert.deepEqual(result.files.sort(), ["catalog.json", "index.html", "src/app.js", "src/calc.js", "style/site.css", "style/theme.css"]);
  assert.equal(result.writable.includes("catalog.json"), false);
  assert.equal(result.imports.length, 6);
  assert.deepEqual(result.external, []);
});

test("web discovery distinguishes object URLs in scripts from CSS file references", t => {
  const script = "<script>link.href = URL.createObjectURL(blob); URL.revokeObjectURL(link.href)</script>";
  const scan = (css: string) => discover(project(t, {
    "index.html": "<style>" + css + "</style>" + script,
  }), "Save the original download");
  assert.doesNotMatch(scan("").warnings.join(" "), /unresolved/i);
  assert.match(scan("body { background: url('./missing.png') }").warnings.join(" "), /unresolved/i);
});

test("package metadata identifies CLI entrypoints and scripts by name, leaving metadata immutable", t => {
  const root = project(t, {
    "tools/package.json": JSON.stringify({ main: "./src/index.cjs", bin: { normalize: "bin/normalize.cjs" },
      scripts: { start: "node bin/normalize.cjs", build: "unexecuted-build" } }),
    "tools/bin/normalize.cjs": "const fn = require('../src/index'); console.log(fn(process.argv[2]))",
    "tools/src/index.cjs": "const ext = require('some-package/fn'); module.exports = ext;",
    "website/index.html": "<h1>Hello</h1>",
    "assets/unused.js": "const data = 'unrelated'",
  });
  const result = discover(root, "Normalize names in the CLI");
  assert.deepEqual(result.entries[0], { path: "tools/bin/normalize.cjs", kind: "node" });
  assert.ok(result.files.includes("tools/package.json"));
  assert.ok(!result.writable.includes("tools/package.json"));
  assert.ok(result.files.includes("tools/src/index.cjs"));
  assert.ok(!result.files.includes("website/index.html"));
  assert.deepEqual(result.external, ["some-package"]);
  assert.deepEqual(result.scripts, ["build", "start"]);
  assert.match(result.warnings.join(" "), /external/i);
  assert.doesNotMatch(JSON.stringify(result), /unexecuted-build/);
});

test("ignored and private inputs, linked files and oversized or binary files stay out of the slice", t => {
  const root = project(t, {
    "cli.js": "console.log(process.argv); require('./hidden'); require('./linked'); require('./secret'); require('./tmp')",
    ".gitignore": "/hidden.js\n**/ignored*.js\n",
    ".hecueignore": "tmp.js\n",
    "hidden.js": "foo", "tmp.js": "foo", "secret.js": "sensitive", "tests/case.js": "foo",
    "fixtures/api.ts": "foo", ".local/task.js": "foo", "x/ignored-1.js": "foo",
    "node_modules/pkg/dep.js": "foo", "dist/app.js": "foo", "webpack.config.ts": "foo",
    "big.js": "x".repeat(220 * 1024 + 1), "binary.js": Buffer.from([1, 0, 2]), "shared.js": "linked",
  });
  linkSync(join(root, "shared.js"), join(root, "hard.js"));
  symlinkSync(join(root, "tests/case.js"), join(root, "linked.js"));
  symlinkSync(root, join(root, "cycle"));
  const result = discover(root, "Fix CLI output");
  assert.deepEqual(result.files, ["cli.js"]);
  assert.ok(result.omitted > 0);
  assert.match(result.warnings.join(" "), /unresolved/i);
  assert.doesNotMatch(JSON.stringify(result), /sensitive|secret|hidden|linked/);
  assert.throws(() => discover(join(root, "cycle"), "Fix CLI output"), /directory/i);
});

test("the graph keeps the matching entry first and bounds the number and bytes of selected files", t => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 100; i++) files["src/m" + i + ".js"] = "export const x = 1;" + " ".repeat(4000);
  files["src/tool.js"] = Object.keys(files).map(name => "require('./" + name.slice(4) + "');").join("\n")
    + "console.log(process.argv[2]);";
  files["src/other.js"] = "console.log(process.argv[2]);";
  const root = project(t, files);
  chmodSync(join(root, "src/tool.js"), 0o444);
  const request = "Fix src/tool.js CLI output";
  const result = discover(root, request);
  assert.deepEqual(result, discover(root, request));
  assert.equal(result.entries[0]?.path, "src/tool.js");
  assert.ok(result.files.length <= 64 && result.files.length > 2);
  assert.ok(result.writable.length <= 32);
  assert.ok(!result.writable.includes("src/tool.js"));
  assert.ok(result.files.reduce((n, file) => n + Buffer.byteLength(files[file]!), 0) <= 220 * 1024);
  assert.match(result.warnings.join(" "), /limit|truncated/i);
  assert.ok(result.imports.every(edge => result.files.includes(edge.from) && result.files.includes(edge.to)));
});

test("a declared browser bundle selects its source and follows local TypeScript imports without running scripts", t => {
  const root = project(t, {
    "package.json": JSON.stringify({ scripts: { build: "esbuild src/main.ts --bundle --outfile=public/app.js" } }),
    "public/index.html": '<script src="./app.js"></script>',
    "src/main.ts": `import { format } from "./format.js"; document.body.innerText = format(123);`,
    "src/format.ts": "export function format(n:number) { return n.toFixed(1) }",
    "src/unused.ts": "throw Error('unused')",
  });
  const result = discover(root, "Fix the rendered page");
  assert.deepEqual(result.entries, [{ path: "public/index.html", kind: "web" }]);
  assert.deepEqual(result.files, ["public/index.html", "package.json", "src/main.ts", "src/format.ts"]);
  assert.deepEqual(result.imports, [
    { from: "public/index.html", to: "src/main.ts" },
    { from: "src/main.ts", to: "src/format.ts" },
  ]);
  assert.match(result.warnings.join(" "), /esbuild entry src\/main.ts with output public\/app.js/);
});

test("comments and source strings cannot attach unrelated files to a selected entry", t => {
  const root = project(t, {
    "cli.js": `// import './unrelated.js'
      /* require('./unused.js') */
      console.log(process.argv[2], "from './other.js'");`,
    "unrelated.js": "console.log('x')", "unused.js": "console.log('x')", "other.js": "console.log('x')",
  });
  const result = discover(root, "Print CLI output");
  assert.deepEqual(result.files, ["cli.js"]);
  assert.deepEqual(result.imports, []);
});

test("a goal naming a deep module selects its owning entry rather than unrelated launchers", t => {
  const root = project(t, {
    "site/index.html": "<h1>Web documentation</h1>",
    "tools/start.js": "const { parse } = require('./run'); console.log(parse(process.argv[2]))",
    "tools/run.js": "module.exports = require('../lib/tokenize.js')",
    "lib/tokenize.js": "exports.parse = x => x;",
    "unrelated.js": "process.stdout.write('x')",
  });
  const result = discover(root, "Fix whitespace in lib/tokenize.js");
  assert.deepEqual(result.entries, [{ path: "tools/start.js", kind: "node" }]);
  assert.deepEqual(result.files, ["tools/start.js", "tools/run.js", "lib/tokenize.js"]);
});

test("an explicitly requested exported function remains callable alongside its importing module", t => {
  const root = project(t, {
    "index.js": "const convert = require('./lib/convert'); exports.format = convert",
    "lib/convert.js": "module.exports = require('./hidden')",
    "lib/hidden.js": "module.exports = x => x",
  });
  const result = discover(root, "Add a CommonJS export in index.js and another function in lib/convert.js.");
  assert.deepEqual(result.entries.map(e => e.path).sort(), ["index.js", "lib/convert.js"]);
  assert.deepEqual(result.entries.map(e => e.kind), ["module", "module"]);
  assert.deepEqual(result.files.sort(), ["index.js", "lib/convert.js", "lib/hidden.js"]);
});

test("native CommonJS resolution selects the JavaScript neighbor while a TypeScript build uses its source", t => {
  const root = project(t, {
    "cli.js": 'const title = require("./title"); console.log(title(process.argv[2]))',
    "cli.ts": 'import title from "./title"; console.log(title(process.argv[2]))',
    "title.js": "module.exports = value => value",
    "title.ts": "export default (value: string) => value.trim()",
  });
  assert.deepEqual(discover(root, "Fix cli.js.").files, ["cli.js", "title.js"]);
  assert.deepEqual(discover(root, "Fix cli.ts.").files, ["cli.ts", "title.ts"]);
});

test("a nested task home cannot contribute stale entries, evidence files or private imports", t => {
  const root = project(t, {
    "index.html": "<h1>Current project</h1>",
    "tasks/archive/state.sqlite": "local journal",
    "tasks/archive/input/index.html": "<h1>Old project</h1>",
    "tasks/archive/job/build/index.html": "<h1>Old proposal</h1>",
    "tasks/archive/job/evidence/probe.js": "throw Error('private')",
  });
  const result = discover(root, "Update the page.");
  assert.deepEqual(result.files, ["index.html"]);
  assert.deepEqual(result.workspace.blockers, []);
  assert.deepEqual(result.workspace.entries, [{ path: "index.html", kind: "web", selected: true }]);
  assert.doesNotMatch(JSON.stringify(result), /tasks|probe|archive/);
  assert.ok(discover(root, "Update tasks/archive/input/index.html.").workspace.blockers.length);
});
