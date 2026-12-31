import type { Usage } from "@hecue/kernel";

export type ModelRequest = {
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
  const properties = writable ? { path: { type: "string", enum: writable }, ...parts } : parts;
  return {
    type: "object", additionalProperties: false, required: ["edits"],
    properties: { edits: { type: "array", items: {
      type: "object", additionalProperties: false, required: Object.keys(properties), properties,
    } } },
  };
}

export function parseEdits(text: string) {
  let answer: { edits?: Record<string, unknown>[] } | null;
  try { answer = JSON.parse(text); } catch { throw new Error("Malformed host proposal"); }
  if (!Array.isArray(answer?.edits) || answer.edits.length < 1 || answer.edits.length > maxEdits ||
      Object.keys(answer).length !== 1) throw new Error("Expected one to eight scoped edits");
  const edits = answer.edits.map(edit => {
    if (typeof edit?.before !== "string" || !edit.before.trim() || typeof edit.after !== "string" ||
        !edit.before.isWellFormed() || !edit.after.isWellFormed() || edit.after.includes("\0") ||
        Object.keys(edit).some(key => !["path", "before", "after"].includes(key))) {
      throw new Error("Invalid host edit");
    }
    return { path: edit.path, before: edit.before, after: edit.after };
  });
  return edits;
}

export function projectEdits(text: string, files: ProjectFiles, wholeFiles = false) {
  const edits = parseEdits(text);
  const changes = new Map<string, { start: number; end: number; after: string }[]>();
  for (const { path, before, after } of edits) {
    const file = files.find(item => item.path === path);
    if (!file?.writable) throw new Error("Edit outside approved project scope");
    if (wholeFiles && file.content !== before) throw new Error("Expected complete original file");
    const start = file.content.indexOf(before);
    if (start < 0 || start !== file.content.lastIndexOf(before)) throw new Error("Expected one exact project target");
    const ranges = changes.get(file.path) ?? [];
    ranges.push({ start, end: start + before.length, after });
    changes.set(file.path, ranges);
  }
  // Apply disjoint ranges from right to left. A prior edit cannot manufacture a later target.
  const replacements = [];
  for (const file of files) {
    const ranges = changes.get(file.path);
    if (!ranges) continue;
    let content = file.content;
    let boundary = content.length;
    for (const { start, end, after } of ranges.sort((a, b) => b.start - a.start)) {
      if (end > boundary) throw new Error("Overlapping project edits");
      content = content.slice(0, start) + after + content.slice(end);
      boundary = start;
    }
    if (!content.trim() || file.content === content) throw new Error("Host returned no change");
    if (Buffer.byteLength(content) > maxBytes) throw new Error("Proposal exceeds limit");
    replacements.push({ path: file.path, content });
  }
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
