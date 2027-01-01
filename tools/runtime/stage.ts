import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { maxBytes } from "../host/edits.ts";
import { freezePatch, manifest, snapshot } from "../host/workspace.ts";

type Candidate = {
  input: string;
  inputDigest: string;
  source: string;
  sourceDigest: string;
  directory: string;
  writable: readonly string[];
  replacements: readonly { path: string; content: string }[] | undefined;
  signal: AbortSignal;
};

// Validate and copy the entire write set before creating even a private build.
function validate({ source, replacements, writable }: Candidate) {
  if (!Array.isArray(replacements) || !replacements.length || replacements.length > writable.length) {
    throw new Error("Invalid project replacement count");
  }
  const seen = new Set<string>();
  const edits: { path: string; content: string }[] = [];
  for (const { path, content } of replacements) {
    if (typeof path !== "string" || !writable.includes(path) ||
        path.split("/").some(part => !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(part))) {
      throw new Error("Out-of-scope project edit");
    }
    if (seen.has(path.toLowerCase())) throw new Error("Duplicate project edit");
    seen.add(path.toLowerCase());
    if (typeof content !== "string" || !content.trim() || !content.isWellFormed() || content.includes("\0") ||
        Buffer.byteLength(content) > maxBytes) throw new Error("Invalid project content");
    const file = join(source, path);
    if (!lstatSync(file).isFile() || readFileSync(file, "utf8") === content) throw new Error("Invalid project target");
    edits.push({ path, content });
  }
  return edits;
}

export function publishCandidate(candidate: Candidate) {
  const { input, inputDigest, source, sourceDigest, directory, writable, signal } = candidate;
  signal.throwIfAborted();
  if (lstatSync(directory, { throwIfNoEntry: false })) throw new Error("Candidate directory already exists");
  if (manifest(source) !== sourceDigest || manifest(input) !== inputDigest) throw new Error("Project proposal source changed");
  const edits = validate(candidate);
  const stage = mkdtempSync(join(dirname(directory), ".hecue-candidate-"));
  try {
    const work = join(stage, "build");
    if (snapshot(source, work) !== sourceDigest) throw new Error("Candidate drift");
    for (const { path, content } of edits) writeFileSync(join(work, path), content);
    const digest = freezePatch(input, work, writable, join(stage, "change.patch"));
    mkdirSync(join(stage, "evidence"));
    if (manifest(source) !== sourceDigest || manifest(input) !== inputDigest) throw new Error("Project proposal source changed");
    signal.throwIfAborted();
    // One same-filesystem rename makes the complete build and cumulative patch visible together.
    renameSync(stage, directory);
    return digest;
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}
