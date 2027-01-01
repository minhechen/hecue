// Capture local build inputs before bundling. The receipt stays outside the archive.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, globSync, lstatSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { actionNames } from "./actions.ts";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const json = file => JSON.parse(read(file));
const receipt = "dist/.candidate.json";
export const clientFiles = [
  ".agents/plugins/marketplace.json", "plugins/hecue/plugin.json",
  ...["hecue", ...actionNames].flatMap(name => [
    `plugins/hecue/skills/${name}/SKILL.md`, `plugins/hecue/skills/${name}/agents/openai.yaml`,
  ]),
  ...actionNames.map(name => `plugins/hecue/skills/${name}/assets/icon.png`),
  ...["appearance.html", "avatar-20.png", "logo-02.svg",
    "logo-01.png", "logo-02.png", "logo-03.png", "logo-04.png", "logo-05.png"]
    .map(file => "plugins/hecue/skills/hecue/assets/" + file),
];
export const operatorGuides = ["docs/installation.md", "docs/allocation.md", "docs/cost.md"];
const artifacts = [...operatorGuides, "LICENSE", "README.md", "VERSION", "cli.mjs", "examples/web/poster/index.html",
  "examples/web/settings/index.html", "package.json", "sdk.d.mts", "sdk.mjs", "writer.mjs", ...clientFiles].sort();

function read(file) {
  if (!lstatSync(file).isFile()) throw new Error("Expected a regular file.");
  return readFileSync(file);
}

export function snapshotEvidence(path) {
  if (!lstatSync(path).isDirectory()) {
    const data = read(path);
    if (!data.length) throw new Error("Empty evidence file.");
    return { bytes: data.length, sha256: hash(data) };
  }
  let bytes = 0;
  const members = [];
  function visit(relative) {
    for (const name of readdirSync(join(path, relative)).sort()) {
      const member = join(relative, name);
      const file = join(path, member);
      if (lstatSync(file).isDirectory()) visit(member);
      else {
        const data = read(file);
        bytes += data.length;
        members.push([member, hash(data)]);
      }
    }
  }
  visit("");
  if (!bytes) throw new Error("Empty evidence directory.");
  return { files: members.length, bytes, sha256: hash(JSON.stringify(members)) };
}

export function inputEntries() {
  // Include new work before it is tracked. Keep private workspaces and generated files out.
  const files = globSync([
    ".github/workflows/**/*", ".gitignore", "CONTRIBUTING.md", "LICENSE", "README.md", "SECURITY.md",
    "VERSION", "package.json", "package-lock.json", "playwright.config.ts", "tsconfig.json",
    "AGENTS.md", "CLAUDE.md", ".agents/plugins/marketplace.json",
    "{packages,tools,browser,test,examples,docs,plugins}/**/*",
  ], { exclude: [
    "**/{node_modules,build,dist,coverage,test-results,playwright-report,private,secrets}/**",
    "**/*.{key,pem,p12,pfx,log,tgz,tsbuildinfo,sqlite*,db*}",
  ] }).sort();
  const entries = [];
  for (const file of files) {
    const stat = lstatSync(file);
    if (!stat.isDirectory()) entries.push([file, stat.mode & 0o111, hash(read(file))]);
  }
  // Bind the discovery links without traversing arbitrary symlinks.
  for (const file of [".agents/skills/hecue", ".claude/skills/hecue", ".github/skills/hecue"]) {
    if (!lstatSync(file, { throwIfNoEntry: false })) continue;
    const target = readlinkSync(file);
    if (target !== "../../plugins/hecue/skills/hecue") throw new Error("Unexpected skill link.");
    entries.push([file, "link", hash(target)]);
  }
  return entries;
}

export function snapshotInputs() {
  const entries = inputEntries();
  return { files: entries.length, sha256: hash(JSON.stringify(entries)) };
}

function snapshotBuild() {
  const outputs = Object.fromEntries(artifacts.map(name => [name, hash(read("dist/" + name))]));
  return { inputs: snapshotInputs(), outputs, node: process.version, platform: process.platform, arch: process.arch };
}

export function recordBuild(inputs) {
  const snapshot = snapshotBuild();
  if (!isDeepStrictEqual(inputs, snapshot.inputs)) throw new Error("Inputs changed while building.");
  writeFileSync(receipt, JSON.stringify(snapshot) + "\n", { mode: 0o600 });
}

function reservedScan(file) {
  const list = read(file);
  const normalize = text => text.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  const names = list.toString().split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  if (!names.length) throw new Error("Empty name list.");
  const patterns = names.map(name => {
    const words = normalize(name).match(/[a-z0-9]+/g);
    if (!words) throw new Error("Invalid name list.");
    return new RegExp("(^|[^a-z0-9])" + words.join("[^a-z0-9]*") + "($|[^a-z0-9])");
  });
  for (const name of artifacts) {
    const text = normalize(name.endsWith(".png") ? name : name + "\n" + read("dist/" + name));
    if (patterns.some(pattern => pattern.test(text))) throw new Error("Reserved name in " + name);
  }
  return { count: names.length, sha256: hash(list) };
}

// Read only the known members through stdout. Never unpack files into the checkout.
export function checkArchive(archive) {
  const snapshot = snapshotBuild();
  if (!isDeepStrictEqual(snapshot, json(receipt))) throw new Error("Build inputs or outputs changed. Rebuild and retest.");
  const input = read(archive);
  const tar = (...args) => execFileSync("tar", args, { input, maxBuffer: 8 * 1024 * 1024, timeout: 15000 });
  const names = tar("-tzf", "-").toString().trimEnd().split("\n").sort();
  if (!isDeepStrictEqual(names, artifacts.map(name => "package/" + name))) throw new Error("Archive file list differs.");
  const modes = tar("-tvzf", "-").toString().trimEnd().split("\n");
  if (!modes.every(line => line.startsWith("-")) || !modes.some(line => /^-..x.* package\/cli\.mjs$/.test(line))) {
    throw new Error("Expected ordinary files and an executable CLI.");
  }
  for (const name of artifacts) {
    if (hash(tar("-xOzf", "-", "package/" + name)) !== snapshot.outputs[name]) throw new Error("Archive differs at " + name);
  }
  return { ...snapshot, archiveSha256: hash(input) };
}

async function environment(lock) {
  const versions = {};
  for (const [id, pkg] of Object.entries(lock.packages)) {
    if (!id.startsWith("node_modules/") || pkg.link || (pkg.optional && !existsSync(id))) continue;
    if (json(join(id, "package.json")).version !== pkg.version) throw new Error("Installed dependency differs from lock.");
    versions[id.slice("node_modules/".length)] = pkg.version;
  }
  const { chromium } = await import("playwright");
  const { revision, browserVersion } = json("node_modules/playwright-core/browsers.json")
    .browsers.find(browser => browser.name === "chromium-headless-shell");
  const executable = chromium.executablePath();
  let cache = dirname(executable);
  while (dirname(cache) !== cache && !cache.endsWith("/chromium-" + revision)) cache = dirname(cache);
  if (cache === dirname(cache)) throw new Error("Unexpected Chromium installation layout.");
  const shells = globSync("chromium_headless_shell-" + revision + "/**/chrome-headless-shell", { cwd: dirname(cache) });
  if (shells.length !== 1) throw new Error("Expected one pinned Chromium headless shell.");
  return {
    osRelease: release(), nodeSha256: hash(read(process.execPath)),
    npm: execFileSync("npm", ["--offline", "--version"], { encoding: "utf8", timeout: 15000 }).trim(),
    dependencies: versions, chromium: { revision, browserVersion, launcherSha256: hash(read(executable)),
      headlessSha256: hash(read(join(dirname(cache), shells[0]))) },
  };
}

async function fingerprint(archive, files, reserved) {
  const version = read("VERSION").toString().trim();
  const lock = json("package-lock.json");
  if ([lock, lock.packages[""], json("package.json"), json("dist/package.json")].some(pkg => pkg.version !== version)) {
    throw new Error("Version mismatch.");
  }
  const evidence = files.map(snapshotEvidence);
  return {
    format: 1, version, ...checkArchive(archive), lockSha256: hash(read("package-lock.json")),
    environment: await environment(lock), reserved: reserved ? reservedScan(reserved) : null, evidence,
  };
}

// The order is part of the private qualification receipt.
export function qualificationFiles(root, reserved) {
  return ["checks.log", "browser.log", "self.log", "package.log",
    ...(reserved ? ["names.log"] : []), "archive.log", "self"].map(name => join(root, name));
}

export async function verifyCandidate(manifest, archive, files, reserved) {
  const report = await fingerprint(archive, files, reserved);
  if (!isDeepStrictEqual(report, json(manifest))) {
    throw new Error("Candidate fingerprint differs. Check the archive, environment, name list and ordered evidence.");
  }
  return report;
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { reserved: { type: "string" } } });
  const [action, manifest, archive, ...files] = positionals;
  if (!["create", "verify"].includes(action) || !files.length) {
    throw new Error("Usage: node tools/candidate.mjs create|verify MANIFEST ARCHIVE EVIDENCE... [--reserved FILE]");
  }
  const report = action === "create" ? await fingerprint(archive, files, values.reserved)
    : await verifyCandidate(manifest, archive, files, values.reserved);
  if (action === "create") {
    writeFileSync(manifest, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  }
  console.log(action === "create" ? "Recorded local fingerprint." : "Local fingerprint matches.",
    "Archive SHA-256", report.archiveSha256, "Evidence inputs", report.evidence.length);
}

if (import.meta.main) main().catch(error => {
  // File and subprocess errors can include private paths.
  console.error(error.code || error.status != null ? "Candidate check failed. Check files and tools." : error.message);
  process.exitCode = 1;
});
