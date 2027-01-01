import { createHash } from "node:crypto";
import type { Usage } from "@hecue/kernel";

const reasons = {
  anchor: "Expected one exact project target",
  overlap: "Overlapping project edits",
  unchanged: "Host returned no change",
  count: "Too many scoped edits",
  ambiguous: "Ambiguous proposal",
} as const;
export type RetryHint = keyof typeof reasons;
export function isRetryHint(value: unknown): value is RetryHint {
  return typeof value === "string" && Object.hasOwn(reasons, value);
}

// Only these output failures may be considered for a separately metered retry.
export class ProposalError extends Error {
  readonly code: RetryHint;
  constructor(code: RetryHint) {
    if (!isRetryHint(code)) throw new Error("Invalid proposal retry hint");
    super(reasons[code]);
    this.name = "ProposalError";
    this.code = code;
  }
}

export type ModelRequest = {
  model?: string;
  retryHint?: RetryHint;
  request: string;
  timeoutMs: number;
  signal: AbortSignal;
  beforeLaunch: () => Promise<void>;
  unlaunched: () => Promise<void>;
  onUsage: (usage: Usage | null) => Promise<void>;
};
export type ProjectFiles = readonly Readonly<{ path: string; content: string; writable: boolean }>[];

export const maxBytes = 512 * 1024;
const maxEdits = 8;

export function responseSchema(writable?: string[]) {
  const parts = { before: { type: "string" }, after: { type: "string" } };
  return editSchema(writable ? { path: { type: "string", enum: writable }, ...parts } : parts);
}

// Small multi-file edits can avoid fragile source excerpts. The host retains
// the complete previous version and checks the snapshot again before writes.
export function compactScope(files: ProjectFiles) {
  const targets = files.filter(file => file.writable);
  return targets.length >= 2 && targets.length <= maxEdits &&
    targets.reduce((bytes, file) => bytes + Buffer.byteLength(file.content), 0) <= 48 * 1024;
}

export function replacementSchema(writable: string[]) {
  return editSchema({ path: { type: "string", enum: writable }, after: { type: "string" } });
}

export function numberedSchema(writable: string[]) {
  return editSchema({ path: { type: "string", enum: writable }, first: { type: "string" },
    last: { type: "string" }, after: { type: "string" } });
}

function editSchema<T extends object>(properties: T) {
  return {
    type: "object", additionalProperties: false, required: ["edits"],
    properties: { edits: { type: "array", minItems: 1, maxItems: maxEdits, items: {
      type: "object", additionalProperties: false, required: Object.keys(properties), properties,
    } } },
  };
}

function editList(text: string, fields: readonly string[], scope?: ProjectFiles) {
  let answer: { edits?: Record<string, unknown>[] } | null;
  try { answer = JSON.parse(text); } catch { throw new Error("Malformed host proposal"); }
  if (!Array.isArray(answer?.edits) || answer.edits.length < 1 || answer.edits.length > (scope ? 32 : maxEdits) ||
      Object.keys(answer).length !== 1) throw new Error("Expected one to eight scoped edits");
  const entries = answer.edits.map(edit => {
    if (typeof edit?.after !== "string" || !edit.after.isWellFormed() || edit.after.includes("\0") ||
        fields.some(key => typeof edit[key] !== "string" || !edit[key].trim() || !edit[key].isWellFormed()) ||
        Object.keys(edit).some(key => !["path", "after", ...fields].includes(key))) {
      throw new Error("Invalid host edit");
    }
    if (Buffer.byteLength(edit.after) > maxBytes) throw new Error("Proposal exceeds limit");
    return { path: edit.path, after: edit.after, edit };
  });
  // Check the entire envelope and all permissions before treating an
  // overlong list as a correctable formatting problem.
  if (scope && entries.some(e => !scope.some(file => file.path === e.path && file.writable))) {
    throw new Error("Edit outside approved project scope");
  }
  if (entries.length > maxEdits) throw new ProposalError("count");
  return entries;
}

export function parseEdits(text: string) {
  return editList(text, ["before"]).map(({ path, after, edit }) => ({ path, before: edit.before as string, after }));
}

// A short copyable label binds an ordinal to the exact file snapshot.
// It is a locator only. The runtime independently checks the full manifest.
function rows(path: string, content: string) {
  const snapshot = createHash("sha256").update(path).update("\0").update(content).digest();
  let start = 0;
  return content.split(/\r?\n/).map((line, index) => {
    const end = start + line.length;
    const number = String(index + 1);
    const tag = createHash("sha256").update(snapshot).update(number).digest("hex").slice(0, 8);
    const row = { start, end, label: number + "-" + tag, line };
    start = end + (content[end] === "\r" ? 2 : 1);
    return row;
  });
}

export function numberedFiles(files: ProjectFiles) {
  return files.map(({ path, content, writable }) => {
    if (!writable) return { path, content, writable };
    if (content.split("\n").length > 16384) throw new Error("Too many lines for a numbered correction");
    return { path, writable, lines: rows(path, content).map(({ label, line }) => [label, line] as const) };
  });
}

function interval({ path, content }: ProjectFiles[number], edit: Record<string, unknown>, numbered: boolean) {
  if (numbered) {
    const lines = rows(path, content);
    const first = lines.find(row => row.label === edit.first);
    const last = lines.find(row => row.label === edit.last);
    if (!first || !last || first.start > last.start || !content.slice(first.start, last.end).trim()) {
      throw new ProposalError("anchor");
    }
    return { start: first.start, end: last.end };
  }
  const before = edit.before as string;
  const start = content.indexOf(before);
  if (start < 0 || start !== content.lastIndexOf(before)) throw new ProposalError("anchor");
  return { start, end: start + before.length };
}

export function projectEdits(text: string, files: ProjectFiles, mode: boolean | "numbered" | "replacement" = false) {
  const numbered = mode === "numbered";
  const full = mode === "replacement";
  if (full && !compactScope(files)) throw new Error("Full replacements require a compact scope");
  const edits = editList(text, full ? [] : numbered ? ["first", "last"] : ["before"], files).map(({ path, after, edit }) => {
    const file = files.find(item => item.path === path);
    if (!file?.writable) throw new Error("Edit outside approved project scope");
    if (mode === true && file.content !== edit.before) throw new Error("Expected complete original file");
    return { file, after, edit };
  });
  const changes = new Map<string, { start: number; end: number; after: string }[]>();
  for (const { file, edit, after } of edits) {
    const ranges = changes.get(file.path) ?? [];
    if (full && ranges.length) throw new ProposalError("overlap");
    const range = full ? { start: 0, end: file.content.length } : interval(file, edit, numbered);
    ranges.push({ ...range, after });
    changes.set(file.path, ranges);
  }
  // Apply disjoint ranges from right to left. A prior edit cannot manufacture a later target.
  const replacements = [];
  for (const file of files) {
    const ranges = changes.get(file.path);
    if (!ranges) continue;
    // Discard exact echoes only after checking the whole proposal for duplicate paths.
    if (full && file.content === ranges[0]?.after && file.content.trim()) continue;
    let content = file.content;
    let boundary = content.length;
    for (const { start, end, after } of ranges.sort((a, b) => b.start - a.start)) {
      if (end > boundary) throw new ProposalError("overlap");
      if (file.content.slice(start, end) === after) throw new ProposalError("unchanged");
      content = content.slice(0, start) + after + content.slice(end);
      boundary = start;
    }
    if (!content.trim() || file.content === content) throw new ProposalError("unchanged");
    if (Buffer.byteLength(content) > maxBytes) throw new Error("Proposal exceeds limit");
    replacements.push({ path: file.path, content });
  }
  if (!replacements.length) throw new ProposalError("unchanged");
  return replacements;
}

export function projectInputs(options: { request: string; files: ProjectFiles }) {
  const { request } = options;
  const files = options.files.map(({ path, content, writable }) => ({ path, content, writable }));
  const writable = files.filter(file => file.writable === true).map(file => file.path);
  if (typeof request !== "string" || !request.trim() || !writable.length ||
      files.some(file => typeof file.path !== "string" || typeof file.content !== "string" ||
        typeof file.writable !== "boolean" || !file.content.isWellFormed() || file.content.includes("\0") ||
        file.path.split("/").some(part => !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(part))) ||
      new Set(files.map(file => file.path.toLowerCase())).size !== files.length) {
    throw new Error("Invalid project inputs");
  }
  return { files, writable };
}
