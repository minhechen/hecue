// Construct a public subset from the exact bytes of a privately qualified build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { inputEntries, qualificationFiles, verifyCandidate } from "./candidate.mjs";
import { pinnedVersion } from "./host/isolation.ts";

const hash = data => createHash("sha256").update(data).digest("hex");
const read = file => {
  if (!lstatSync(file).isFile()) throw new Error("Expected an ordinary release file.");
  return readFileSync(file);
};

// A clean status alone can miss ignored build inputs, index flags and checkout filters.
function sourceCommit(inputs) {
  const git = (...args) => execFileSync("git", args, {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" },
  });
  const entries = inputEntries();
  if (hash(JSON.stringify(entries)) !== inputs.sha256) throw new Error("Source changed during release preparation.");
  try {
    if (git("rev-parse", "--show-prefix").trim() || git("status", "--porcelain")) return null;
    const commit = git("rev-parse", "--verify", "HEAD").trim();
    const tree = new Set(git("ls-tree", "-rz", commit).split("\0").filter(Boolean));
    for (const [name, mode] of entries) {
      const data = mode === "link" ? Buffer.from(readlinkSync(name)) : read(name);
      const oid = createHash(commit.length === 40 ? "sha1" : "sha256")
        .update("blob " + data.length + "\0").update(data).digest("hex");
      const type = mode === "link" ? "120000" : mode ? "100755" : "100644";
      if (!tree.has(type + " blob " + oid + "\t" + name)) return null;
    }
    return commit;
  } catch {
    return null;
  }
}

export function releaseFiles(candidate, archive, commit, protocolVersion) {
  if (hash(archive) !== candidate.archiveSha256) throw new Error("Archive changed after verification.");
  if (!Number.isSafeInteger(protocolVersion) || protocolVersion < 1) throw new Error("Missing report protocol.");
  const file = "hecue-" + candidate.version + ".tgz";
  const { chromium, dependencies } = candidate.environment;
  // Only select public values. Candidate evidence, paths and the private name list stay local.
  const manifest = Buffer.from(JSON.stringify({
    format: 1, name: "hecue", version: candidate.version,
    source: { kind: commit ? "commit" : "preview", commit,
      files: candidate.inputs.files, sha256: candidate.inputs.sha256, lockSha256: candidate.lockSha256 },
    archive: { file, bytes: archive.length, sha256: candidate.archiveSha256 },
    tested: { platform: candidate.platform, arch: candidate.arch, node: candidate.node,
      playwright: dependencies.playwright, chromium: chromium.browserVersion },
    protocolVersion, experimentalCodexCli: pinnedVersion,
    members: candidate.outputs,
  }, null, 2) + "\n");
  const sums = candidate.archiveSha256 + "  " + file + "\n" + hash(manifest) + "  manifest.json\n";
  return new Map([[file, archive], ["manifest.json", manifest], ["SHA256SUMS", Buffer.from(sums)]]);
}

export function checkFiles(directory, expected) {
  if (!lstatSync(directory).isDirectory() ||
      !isDeepStrictEqual(readdirSync(directory).sort(), [...expected.keys()].sort())) {
    throw new Error("Release file list differs. Keep private files outside the release directory.");
  }
  for (const [name, bytes] of expected) {
    if (!read(join(directory, name)).equals(bytes)) throw new Error("Release differs at " + name);
  }
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { reserved: { type: "string" } } });
  const [action, qualified, target] = positionals;
  if (!["prepare", "verify"].includes(action) || positionals.length !== 3 || !qualified?.trim() ||
      !target?.trim() || values.reserved === "") {
    throw new Error("Usage: npm run release:local -- prepare|verify QUALIFIED DIRECTORY [--reserved FILE]");
  }
  const root = realpathSync(qualified);
  const out = join(realpathSync(dirname(resolve(target))), basename(resolve(target)));
  if (out === root || out.startsWith(root + sep)) throw new Error("Keep release files outside private qualification.");
  const version = read("VERSION").toString().trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Expected a numeric release version.");
  const file = join(root, "hecue-" + version + ".tgz");
  const candidate = await verifyCandidate(join(root, "candidate.json"), file,
    qualificationFiles(root, values.reserved), values.reserved);
  const self = JSON.parse(read(join(root, "self/summary.json")));
  if (self.status !== "passed" || self.challenge !== "detected" || self.holdout !== "detected" ||
      self.previewRestore !== "refused") throw new Error("Incomplete self-check.");
  const protocol = JSON.parse(read(join(root, "self/bundle/report.json"))).protocolVersion;
  const commit = sourceCommit(candidate.inputs);
  const expected = releaseFiles(candidate, read(file), commit, protocol);
  if (action === "prepare") {
    mkdirSync(out, { mode: 0o700 });
    for (const [name, bytes] of expected) writeFileSync(join(out, name), bytes, { flag: "wx" });
  }
  checkFiles(out, expected);
  console.log(commit ? "Source commit " + commit : "PREVIEW ONLY. A clean matching Git commit could not be verified.");
  console.log("Verified release files locally. No publication or approval. SHA256SUMS digest", hash(expected.get("SHA256SUMS")));
}

if (import.meta.main) main().catch(error => {
  console.error(error.code === "EEXIST" ? "Use a new release directory."
    : error.code || error.status != null ? "Check the qualification, files and tools." : error.message);
  process.exitCode = 1;
});
