import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync, copyFileSync, constants, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isUtf8 } from "node:buffer";

const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const maxPatchBytes = 8 * 1024 * 1024;

type FileRecord = { path: string; mode: number; sha256: string };
type Tree = { root: string; files: FileRecord[]; digest: string };

// Scan only prepared snapshots, fixture directories and trusted handoff proposals.
function scan(dir: string, excludeGit = false): Tree {
  if (!lstatSync(dir).isDirectory()) throw new Error("Expected a directory without links");
  const root = realpathSync(dir);
  const files: FileRecord[] = [];
  function walk(folder: string) {
    for (const name of readdirSync(folder).sort()) {
      if (folder === root && name === ".git" && excludeGit) continue;
      if (name.toLowerCase() === ".git") throw new Error("Unexpected Git metadata in candidate");
      const file = join(folder, name);
      const stat = lstatSync(file);
      if (stat.isDirectory()) {
        walk(file);
      } else {
        if (!stat.isFile() || stat.nlink !== 1) throw new Error("Expected regular files without links");
        const path = relative(root, file).split(sep).join("/");
        files.push({ path, mode: stat.mode & 0o777, sha256: hash(readFileSync(file)) });
      }
    }
  }
  walk(root);
  return { root, files, digest: hash(JSON.stringify(files)) };
}

export function manifest(dir: string): string {
  return scan(dir, true).digest;
}

function outputPath(destination: string, inputs: Tree[]): string {
  const target = resolve(destination);
  const path = join(realpathSync(dirname(target)), basename(target));
  if (inputs.some(tree => path === tree.root || path.startsWith(tree.root + sep))) {
    throw new Error("Destination overlaps an input");
  }
  return path;
}

export function snapshot(source: string, destination: string): string {
  const input = scan(source, true);
  const root = outputPath(destination, [input]);
  try {
    mkdirSync(root, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" ||
        !lstatSync(root).isDirectory() || readdirSync(root).length) throw error;
  }
  for (const { path, mode } of input.files) {
    const copy = join(root, path);
    mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
    copyFileSync(join(input.root, path), copy, constants.COPYFILE_EXCL);
    chmodSync(copy, mode);
  }
  if (scan(root).digest !== input.digest) throw new Error("Snapshot drift");
  return input.digest;
}

function changes(base: Tree, candidate: Tree): string[] {
  if (base.files.length !== candidate.files.length) throw new Error("Unexpected file addition or deletion");
  const changed: string[] = [];
  for (const [index, before] of base.files.entries()) {
    const after = candidate.files[index]!;
    if (before.path !== after.path || before.mode !== after.mode) throw new Error("File path or mode changed");
    if (before.sha256 !== after.sha256) changed.push(before.path);
  }
  if (!changed.length) throw new Error("Writer returned no change");
  return changed;
}

function header(digest: string) {
  return "Hecue baseline SHA-256 " + digest + "\n\n";
}

export function freezePatch(base: string, candidate: string, allowed: readonly string[], destination: string): string {
  const input = scan(base, true);
  const result = scan(candidate);
  const out = outputPath(destination, [input, result]);
  let patch = header(input.digest);
  for (const path of changes(input, result)) {
    if (!allowed.includes(path)) throw new Error("Out-of-scope change to " + path);
    if (!/^[A-Za-z0-9._/-]+$/.test(path)) throw new Error("Unsupported patch path");
    const files = [join(input.root, path), join(result.root, path)];
    for (const file of files) {
      const data = readFileSync(file);
      if (!isUtf8(data) || data.includes(0)) throw new Error("Expected a UTF-8 text change");
    }
    const diff = spawnSync("diff", ["-u", "-L", "a/" + path, "-L", "b/" + path, ...files], {
      env: { PATH: process.env.PATH, LC_ALL: "C" }, encoding: "utf8", maxBuffer: maxPatchBytes,
    });
    if (diff.error || diff.status !== 1 || !diff.stdout) throw new Error("Cannot create a unified patch");
    patch += diff.stdout;
    if (Buffer.byteLength(patch) > maxPatchBytes) throw new Error("Patch exceeds size limit");
  }
  if (manifest(base) !== input.digest || scan(candidate).digest !== result.digest) throw new Error("Source drift");
  writeFileSync(out, patch, { flag: "wx", mode: 0o600 });
  return result.digest;
}

export function restorePatch(base: string, patch: string, destination: string, expectedDigest: string,
                             allowed?: readonly string[]): void {
  const original = scan(base, true);
  const out = outputPath(destination, [original]);
  if (lstatSync(out, { throwIfNoEntry: false })) throw new Error("Restore requires a new destination");
  const stat = lstatSync(patch);
  if (!stat.isFile() || stat.size > maxPatchBytes) throw new Error("Invalid patch file");
  const contents = readFileSync(patch, "utf8");
  if (!contents.startsWith(header(original.digest))) throw new Error("Input snapshot drift");
  // freezePatch emits unified text diffs only. Reject Git metadata before
  // restoring permissions so an explicit mode change can never be masked.
  if (/\n(?:diff --git |(?:old|new|new file|deleted file) mode )/.test(contents)) {
    throw new Error("Patch mode changes and Git metadata are unsupported");
  }
  const staging = mkdtempSync(join(dirname(out), ".hecue-restore-"));
  try {
    if (snapshot(base, staging) !== original.digest) throw new Error("Input changed during restore");
    const apply = spawnSync("git", ["apply", "--no-index", "--whitespace=nowarn", "-"], {
      cwd: staging, input: contents, timeout: 10_000,
      env: {
        PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CEILING_DIRECTORIES: dirname(staging),
      },
    });
    if (apply.error || apply.status !== 0) throw new Error("Unable to apply patch to the snapshot");
    // Git recreates edited files using the caller's umask. Restore the
    // original permissions only on regular, unlinked, content-edited files.
    // The full manifest and the permitted changes are still checked below.
    let result = scan(staging);
    let adjusted = false;
    for (const [index, file] of result.files.entries()) {
      const before = original.files[index];
      if (before?.path === file.path && before.sha256 !== file.sha256 && before.mode !== file.mode) {
        chmodSync(join(staging, file.path), before.mode);
        adjusted = true;
      }
    }
    if (adjusted) result = scan(staging);
    const modified = changes(original, result);
    if (allowed && modified.some(path => !allowed.includes(path))) throw new Error("Out-of-scope restored change");
    if (result.digest !== expectedDigest) throw new Error("Restored manifest differs from the candidate");
    renameSync(staging, out);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
