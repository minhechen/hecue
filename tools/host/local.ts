import { createHash } from "node:crypto";
import { createReadStream, lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Usage } from "@hecue/kernel";
import { projectEdits, projectInputs, responseSchema, type ModelRequest, type ProjectFiles } from "./edits.ts";
import { checkIsolation, isolated } from "./isolation.ts";
import { runProcess } from "./process.ts";

export const localVersion = "llama-b13810-qwen2.5-coder-0.5b-instruct-q4_k_m";
const pins: Record<string, string> = {
  "runtime/llama-completion": "929f0038292c156ef823e9d8df2e5d43e46d018b819cb0ae4c0bfe411e5f201c",
  "runtime/libllama-completion-impl.dylib": "7d83aae68af1cadce0cfccd5b11a1b0cb09b59f4aa169bf9ab06d64b254233ea",
  "runtime/libllama-common.1.dylib": "9d88fec3c1309f5e4fbbfb39b714edf910b700a812bf0e72f46973b2648a703f",
  "runtime/libllama.1.dylib": "1c93263f41a7155b655b205872e64622fe1d2891e12ce23b9e32a89fe92972c4",
  "runtime/libggml.1.dylib": "d6761ed15d56591962c45b2f09e62d6dc0dad1529d9f7edbc634ab5665279c21",
  "runtime/libggml-cpu.1.dylib": "4b09fa86f968b79a8746e9bf5a2452503c0b13850abd5bbc580fcf09f970d141",
  "runtime/libggml-blas.1.dylib": "9efcc513016dfb65996c12e273a3b1b601b1de63d9bfe42f882c24a605efbeca",
  "runtime/libggml-metal.1.dylib": "36616849ed50e92ba6972049f1f2a502029c4fe37d05d07cdb76f5eb6cb0062a",
  "runtime/libggml-rpc.1.dylib": "36e2ea47816ee35d75dd6c0b0833f9cfac814a4570c9876ff4bef3140a744a0e",
  "runtime/libggml-base.1.dylib": "836f4934884528ab68fae83195a17e6c77154649239ffb37391149b70f2e106d",
  "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf": "1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32",
};
const model = "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf";
const marker = " [end of text]";

// Measure evaluated prompt tokens and sampled completion tokens, excluding the stop token.
// This build evaluates all but the last generated token when it reaches its output cap.
export function localUsage(perf: string, complete: boolean): Usage | null {
  function count(field: string, unit: string) {
    const prefix = new RegExp("^common_perf_print: +" + field + " time ");
    const lines = perf.split("\n").filter(line => prefix.test(line));
    if (lines.length !== 1) return NaN;
    const match = lines[0]!.replace(prefix, "").match(new RegExp(
      "^ *= +[0-9]+(?:[.][0-9]+)? ms / +([0-9]+) " + unit + "(?: +[(][^()]+[)])? *$"));
    return Number(match?.[1]);
  }
  const inputTokens = count("prompt eval", "tokens");
  const runs = count("eval", "runs");
  const total = count("total", "tokens");
  const sampled = count("samplers", "tokens");
  const outputTokens = sampled - inputTokens - Number(complete);
  if (![inputTokens, runs, total, sampled, outputTokens].every(n => Number.isSafeInteger(n) && n > 0) ||
      total !== runs + inputTokens || sampled !== total + 1 || total > 4096 || outputTokens > 768) return null;
  return { inputTokens, outputTokens };
}

async function preflight(cwd: string, signal?: AbortSignal) {
  const home = process.env.HECUE_LLAMA_HOME;
  if (!home || process.platform !== "darwin" || process.arch !== "arm64") {
    throw new Error("Set HECUE_LLAMA_HOME on Apple silicon with the pinned offline runtime and model");
  }
  const root = realpathSync(home);
  if (!lstatSync(join(root, "runtime")).isDirectory()) throw new Error("Invalid local runtime directory");
  const resources = [];
  for (const [name, expected] of Object.entries(pins)) {
    const path = join(root, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 491400064) throw new Error("Invalid local host file");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path, { signal, highWaterMark: 1024 * 1024 })) hash.update(chunk);
    if (hash.digest("hex") !== expected) throw new Error("Local runtime or model digest mismatch");
    resources.push(path);
  }
  checkIsolation(cwd, true);
  const host = isolated(cwd, join(root, "runtime/llama-completion"), false, resources);
  const version = await runProcess({ ...host, args: [...host.args, "--version"], ...(signal && { signal }),
    input: "", timeoutMs: 5000, maxBytes: 4096 });
  if (version.code || version.signal || !/^version: 1\.2\.0-dev \(build 13810, commit 2bbde6cd1\)$/m.test(version.stdout + version.stderr)) {
    throw new Error("Incompatible or unavailable offline host");
  }
  return { host, weights: join(root, model) };
}

export async function probeLocal() {
  const cwd = mkdtempSync(join(tmpdir(), "hecue-local-probe-"));
  try {
    await preflight(cwd);
    return { supported: true, version: localVersion, offline: true, scope: "authored project checks" };
  } catch (error) {
    return { supported: false, version: null, reason: reason(error) };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

function reason(error: unknown) {
  return error instanceof Error && !("path" in error) ? error.message : "Pinned offline files unavailable";
}

type LocalRequest = ModelRequest & { files: ProjectFiles };

// For an explicitly located insertion the host owns the unchanged bytes.
// This keeps the small writer from transcribing unrelated string escapes.
function localInsertion(options: Pick<LocalRequest, "request" | "files">) {
  let goal: unknown;
  try { goal = JSON.parse(options.request).goal; } catch { return; }
  if (typeof goal !== "string") return;
  const match = /^Insert a guard before line (\d+)\b/i.exec(goal);
  if (!match) return;
  const targets = options.files.filter(f => f.writable);
  const target = targets[0];
  if (targets.length !== 1 || !target) throw new Error("A guard requires one writable file");
  if (!/\.[cm]?[jt]s$/.test(target.path)) throw new Error("A guard requires JavaScript or TypeScript");
  const rows = target.content.split("\n");
  const index = Number(match[1]) - 1;
  const anchor = rows[index];
  if (!anchor?.trim() || anchor.replace(/\r$/, "").includes("\r")) throw new Error("Invalid guard line");
  const prefix = rows.slice(0, index).join("\n") + (index ? "\n" : "");
  const indent = anchor.match(/^[ \t]*/)![0];
  const newline = anchor.endsWith("\r") || prefix.endsWith("\r\n") ? "\r\n" : "\n";
  return {
    path: target.path, index, goal,
    grammar: 'root ::= "if (" [^\\r\\n();{}]+ ") return " ("false" | "true" | "null" | "undefined") ";"',
    apply(text: string) {
      if (!/^if \([^\r\n\u2028\u2029();{}]+\) return (?:false|true|null|undefined);$/u.test(text)) {
        throw new Error("Expected a single guard statement");
      }
      const after = prefix + indent + text + newline + target.content.slice(prefix.length);
      return projectEdits(JSON.stringify({ edits: [{ path: target.path, before: target.content, after }] }), options.files, true);
    },
  };
}

export function localInput(options: Pick<LocalRequest, "request" | "files">) {
  const { writable, files } = projectInputs(options);
  const insertion = localInsertion({ files, request: options.request });
  const contents = files.map(f => {
    if (insertion && insertion.path === f.path) {
      const lines = f.content.split("\n");
      lines.splice(insertion.index, 0, "<INSERT>");
      return "Edit " + f.path + ":\n" + lines.join("\n");
    }
    return (f.writable ? "Edit " : "Read only ") + f.path + ":\n" + f.content;
  }).join("\n");
  const prompt = [
    "<|im_start|>system",
    insertion ? "Fill <INSERT> with the missing JavaScript if statement. Output just that single statement, no explanation.<|im_end|>" :
    "Correct the failed behavior. Answer with JSON containing edits. For each file to edit, supply path, before (full file), and after (the complete corrected file). Preserve unrelated code.<|im_end|>",
    "<|im_start|>user", insertion?.goal ?? options.request, contents + "<|im_end|>", "<|im_start|>assistant", "",
  ].join("\n");
  if (Buffer.byteLength(prompt) > 3200) throw new Error("Offline prompt exceeds 3200 bytes");
  // A forced original lets the model concentrate on the replacement without
  // weakening the shared target, scope or overlap checks.
  const targets = files.filter(f => f.writable).map(f => f.content);
  const schema = responseSchema(writable);
  Object.assign(schema.properties.edits.items.properties.before, { enum: [...new Set(targets)] });
  return { prompt, files, schema, insertion };
}

export async function proposeLocally(options: LocalRequest, version: string) {
  if (version !== localVersion) throw new Error("Incompatible local host version");
  if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 1800000) {
    throw new Error("Invalid host time budget");
  }
  const { signal } = options;
  signal.throwIfAborted();
  const deadline = performance.now() + options.timeoutMs;
  const { files, prompt, schema, insertion } = localInput(options);
  const cwd = mkdtempSync(join(tmpdir(), "hecue-local-"));
  try {
    const { host, weights } = await preflight(cwd, signal).catch(error => { throw new Error(reason(error)); });
    writeFileSync(join(cwd, "input"), prompt, { flag: "wx", mode: 0o600 });
    writeFileSync(join(cwd, "format"), insertion?.grammar ?? JSON.stringify(schema), { flag: "wx", mode: 0o600 });
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw new Error("Host timeout before dispatch");
    await options.beforeLaunch();
    const timeoutMs = Math.floor(deadline - performance.now());
    if (signal.aborted || timeoutMs < 1) {
      await options.unlaunched();
      throw new Error("Host stopped before dispatch");
    }
    const response = await runProcess({ ...host, args: [...host.args, "--offline", "--no-conversation",
      "--no-display-prompt", "--simple-io", "--no-escape", "--perf", "--no-warmup", "--device", "none",
      "-ngl", "0", "-c", "4096", "-t", "4", "-n", "768", "--no-log-prefix", "--no-log-timestamps",
      "--temp", "0", "--seed", "1", "-m", weights, "-f", "input", insertion ? "--grammar-file" : "--json-schema-file", "format"],
      signal, timeoutMs, input: "", strictUtf8: true, maxBytes: 256 * 1024 });
    const output = response.stdout.trimEnd();
    const complete = output.endsWith(marker);
    const usage = localUsage(response.stderr, complete);
    await options.onUsage(usage);
    if (!usage) throw new Error("Missing or invalid offline usage. Additional dispatch is blocked.");
    if (response.code !== 0 || !complete) throw new Error("Offline proposal failed or was truncated");
    const proposal = output.slice(0, -marker.length);
    return { usage, replacements: insertion ? insertion.apply(proposal) : projectEdits(proposal, files, true) };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
