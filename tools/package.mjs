import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "esbuild";
import ts from "typescript";
import { clientFiles, operatorGuides, snapshotInputs, recordBuild } from "./candidate.mjs";

// Run in the project root. Package only the named runtime entry points and fixtures.
const read = path => readFileSync(path, "utf8");
const version = read("VERSION").trim();
const root = JSON.parse(read("package.json"));
if (root.version !== version) throw new Error("package.json does not match VERSION");
const inputs = snapshotInputs();
const playwright = root.devDependencies.playwright;
if (playwright !== "1.61.1") throw new Error("Expected Playwright 1.61.1");

const output = "dist";
const assets = ["examples/web/poster/index.html", "examples/web/settings/index.html", ...clientFiles, ...operatorGuides];
if (JSON.parse(read("plugins/hecue/plugin.json")).version !== version) throw new Error("Plugin version differs from VERSION");
const metadata = {
  name: "hecue", description: "Outcome-Driven Agent Framework", version, private: true, type: "module", license: "MIT",
  engines: { node: ">=24 <25" },
  bin: { hecue: "cli.mjs" },
  exports: { "./sdk": { types: "./sdk.d.mts", import: "./sdk.mjs" } },
  dependencies: { playwright, esbuild: root.devDependencies.esbuild },
  files: ["cli.mjs", "writer.mjs", "sdk.mjs", "sdk.d.mts", "VERSION", ...assets],
};

const declaration = ts.transpileDeclaration(read("tools/sdk.ts"), { fileName: "sdk.ts" });
if (declaration.diagnostics?.length) throw new Error("Failed to generate the report reader declaration");
const options = {
  bundle: true, platform: "node", format: "esm", target: "node24",
  external: ["playwright", "esbuild"], outdir: output, outExtension: { ".js": ".mjs" },
};
await build({
  ...options, entryPoints: { cli: "tools/cli.ts" },
  // Bundled CommonJS dependencies still need access to Node built-ins.
  banner: { js: '#!/usr/bin/env node\nimport { createRequire as makeRequire } from "node:module"; const require = makeRequire(import.meta.url);' },
});
await build({ ...options, entryPoints: { writer: "tools/runtime/writer.ts", sdk: "tools/sdk.ts" } });
chmodSync(join(output, "cli.mjs"), 0o755);
writeFileSync(join(output, "sdk.d.mts"), declaration.outputText);
const guide = read(new URL("./archive-readme.md", import.meta.url));
writeFileSync(join(output, "README.md"), guide.replaceAll("{{VERSION}}", version).replaceAll("](../docs/", "](docs/"));
for (const file of ["LICENSE", "VERSION", ...assets]) {
  mkdirSync(join(output, dirname(file)), { recursive: true });
  copyFileSync(file, join(output, file));
}
writeFileSync(join(output, "package.json"), JSON.stringify(metadata, null, 2) + "\n");
recordBuild(inputs);
