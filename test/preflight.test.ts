import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { createIntent, createProject } from "../tools/project/plan.ts";
import { route } from "../tools/route.ts";

function fixture(t: TestContext, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "hecue-preflight-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "tasks");
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const plan = (request: string) => createIntent(home, "task", root, request, { maxCalls: 3 });
  return { home, root, plan };
}

test("an incompatible fixed TCP listener is blocked before planning or creating task state", async t => {
  for (const source of [
    'require("node:http").createServer().listen(3000);',
    'require("node:http").createServer((req,res) => res.end("ready")).listen(3000);',
    'const server = require("http").createServer(); const PORT = 8080; server.listen(PORT, "localhost");',
    'import { createServer } from "node:http"; createServer(() => {}).listen({ port: 8000 });',
    'import { createServer } from "node:http"; createServer(() => {}).listen(Number(process.env.PORT) || 4000);',
  ]) {
    const { plan, home, root } = fixture(t, { "server.js": source });
    const goal = "Persist the API result after a server restart.";
    const preview = route(root, goal, "auto");
    assert.equal("next" in preview && preview.next, "scope");
    await assert.rejects(plan(goal), /HECUE_SOCKET/);
    assert.equal(existsSync(home), false);
  }
});

test("missing required local imports and unsupported direct browser sources block intent dispatch", async t => {
  for (const files of [
    { "cli.js": 'const load = require("./missing"); console.log(load(process.argv[2]));' },
    { "cli.js": 'console.log(require("./missing.js"));' },
    { "cli.mjs": 'import "./lib.mjs";', "lib.mjs": 'export {get} from "./missing.js";' },
    { "cli.mjs": 'import "./lib.js";', "lib.ts": "export const x = 1;" },
    { "cli.mjs": 'import "./lib";', "lib.js": "export const x = 1;" },
    { "cli.cjs": 'const lib = require("./lib"); console.log(lib);', "lib.ts": "export const x = 1;" },
    { "index.html": '<script type="module" src="main.ts"></script>', "main.ts": "const value: number = 12" },
    { "index.html": '<script src="unavailable.js"></script>' },
    { "index.html": '<script type="module">import "./missing.js";</script>' },
  ] as Record<string, string>[]) {
    const { plan, home, root } = fixture(t, files);
    const goal = "Fix the displayed result.";
    const preview = route(root, goal, "auto");
    assert.equal("next" in preview && preview.next, "scope");
    await assert.rejects(plan(goal), /local dependency|browser build/);
    assert.equal(existsSync(home), false);
  }
});

test("supported entries remain usable despite unrelated programs, optional loads or source comments", async t => {
  const common = { "unrelated.js": 'require("./unused.js");' };
  const sets: [string, Record<string, string>][] = [
    ["Fix the API", { "server.mjs": 'import {createServer} from "node:http"; createServer().listen(process.env.HECUE_SOCKET || 3000);' }],
    ["Fix the API", { "server.mjs": 'import {createServer} from "node:http"; createServer().listen(process.env.PORT || 3000);' }],
    ["Fix lib.ts", { "lib.ts": "export const convert = (value: string) => value.trim();" }],
    ["Fix CLI output", { "cli.js": 'try { require("./absent"); } catch {} console.log(process.argv[2]);' }],
    ["Fix CLI output", { "cli.cjs": 'const lib = require("./lib"); console.log(lib);', "lib.js": "module.exports = 1;" }],
    ["Fix cli.js", { "cli.js": '/* require("./absent") */ const hint = "app.listen(3000)"; console.log(hint, process.argv[2]);' }],
    ["Fix cli.js", { "cli.js": 'const sample = `API example\nimport "./missing.mjs";\n`; console.log(sample);' }],
    ["Fix the web page", { "index.html": '<script nomodule src="unused.ts"></script><p>Ready</p>' }],
    ["Fix the web page", { "index.html": '<!--<script src="missing.ts"></script>--><p>Hello</p>',
      "server.js": 'require("node:http").createServer().listen(3000);' }],
    ["Fix CLI titles", { "cli.ts": 'import {f} from "./title.js"; console.log(f(process.argv[2]));',
      "title.ts": "export function f(x: string){ return x; }" }],
    ["Fix the web page", { "index.html": '<script type="module" src="dist/site.js"></script>',
      "package.json": JSON.stringify({ scripts: { build: "esbuild src/app.ts --bundle --outfile=dist/site.js" } }),
      "src/app.ts": "document.title='Site';" }],
  ];
  for (const [goal, files] of sets) {
    const result = await fixture(t, { ...files, ...common }).plan(goal);
    assert.deepEqual(result.state.charges, []);
    assert.equal(result.state.plan.intent?.stage, "mapped");
  }
});

test("an explicit JSON project still controls its own build and measurement scope", async t => {
  const { home, root } = fixture(t, { "cli.cjs": 'require("./missing");' });
  const result = await createProject(home, "explicit", root, {
    projectId: "cli", request: "Handle a missing file.", files: ["cli.cjs"], share: [], writable: ["cli.cjs"],
    checks: [{ id: "error", kind: "node", expectation: "Report the failure.", entry: "cli.cjs",
      stdin: "", args: [], stdout: "", stderr: "Missing file\n", exitCode: 1 }],
  });
  assert.equal(result.state.plan.intent, undefined);
});
