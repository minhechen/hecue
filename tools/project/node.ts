import { randomUUID } from "node:crypto";
import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseModuleJson, validateModuleArguments, type ModuleCheck, type NodeCheck } from "@hecue/contracts";
import { isolated } from "../host/isolation.ts";
import { runProcess } from "../host/process.ts";
import { snapshot } from "../host/workspace.ts";

export type NodeReading = { stdout: string; stderr: string; exitCode: number };
const maxBytes = 128 * 1024;

// Replay uses exactly the same comparison as the observer. A crash or missing
// stream is not an observed exit, even for a case expecting a nonzero code.
function validate(value: unknown): asserts value is NodeReading {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).sort().join(",") !== "exitCode,stderr,stdout" ||
      !("stdout" in value && typeof value.stdout === "string") ||
      !("stderr" in value && typeof value.stderr === "string") ||
      !("exitCode" in value && typeof value.exitCode === "number" &&
        Number.isInteger(value.exitCode) && value.exitCode >= 0 && value.exitCode <= 255) ||
      !value.stdout.isWellFormed() || !value.stderr.isWellFormed() ||
      Buffer.byteLength(value.stdout) + Buffer.byteLength(value.stderr) > maxBytes ||
      value.stderr.startsWith("sandbox-exec:")) {
    throw new Error("Invalid Node observation or isolation failure");
  }
}

export function judgeNode(check: NodeCheck, reading: unknown): boolean {
  validate(reading);
  return reading.stdout === check.stdout && reading.stderr === check.stderr && reading.exitCode === check.exitCode;
}

export async function observeNode(
  check: NodeCheck, work: string, signal: AbortSignal, expectedDigest?: string,
): Promise<NodeReading> {
  return runNode(check.entry, ["--", check.entry, ...check.args], check.stdin, work, signal, expectedDigest);
}

async function runNode(
  entry: string, args: string[], input: string, work: string, signal: AbortSignal, expectedDigest?: string,
): Promise<NodeReading> {
  signal.throwIfAborted();
  if (entry.split("/").some(part => !part || part.startsWith(".") || part.includes("\\"))) {
    throw new Error("Expected a project-relative Node entry");
  }
  const temp = mkdtempSync(join(tmpdir(), "hecue-node-"));
  try {
    const digest = snapshot(work, temp);
    if (expectedDigest !== undefined && digest !== expectedDigest) throw new Error("Node build drift");
    if (!lstatSync(join(temp, entry), { throwIfNoEntry: false })?.isFile()) {
      throw new Error("Missing Node entry");
    }
    // No package manager, shell, startup hooks, inherited keys or writable source.
    const host = isolated(temp, process.execPath);
    const result = await runProcess({
      ...host,
      args: [...host.args, "--permission", "--allow-fs-read=" + host.cwd, "--no-addons",
        "--no-global-search-paths", "--max-old-space-size=128", ...args],
      input, timeoutMs: 5_000, maxBytes, strictUtf8: true, signal,
    });
    signal.throwIfAborted();
    const reading = { stdout: result.stdout, stderr: result.stderr, exitCode: result.code };
    validate(reading);
    return reading;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const failures = ["import-failed", "missing-export", "not-callable", "threw", "non-json", "no-result"] as const;
export type ModuleReading = { result: string; argumentsUnchanged?: boolean } | { failure: typeof failures[number] };

function validateModule(value: unknown): asserts value is ModuleReading {
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype &&
      (Object.keys(value).length === 1 || ("result" in value && "argumentsUnchanged" in value &&
        typeof value.argumentsUnchanged === "boolean" && Object.keys(value).length === 2))) {
    if ("result" in value && typeof value.result === "string" && Buffer.byteLength(value.result) <= maxBytes) return;
    if ("failure" in value && failures.some(reason => reason === value.failure)) return;
  }
  throw new Error("Invalid module observation");
}

export function judgeModule(check: ModuleCheck, reading: unknown): boolean {
  validateModuleArguments(check.arguments);
  validateModule(reading);
  const expected = parseModuleJson(check.result);
  if ("result" in reading && (check.preserveArguments !== undefined) !== Object.hasOwn(reading, "argumentsUnchanged")) {
    throw new Error("Missing or unexpected module argument observation");
  }
  return "result" in reading && (!check.preserveArguments || reading.argumentsUnchanged === true) &&
    isDeepStrictEqual(parseModuleJson(reading.result), expected);
}

// This fixed program receives only the public entry and function inputs. Frame
// its reply separately from ordinary library logs. Only the host sees the oracle.
const moduleRunner = String.raw`
  import { readFileSync } from "node:fs";
  import { pathToFileURL } from "node:url";
  import { isDeepStrictEqual } from "node:util";
  const { frame, name, input, preserve } = JSON.parse(readFileSync(0, "utf8"));
  const args = JSON.parse(input);
  const write = process.stdout.write.bind(process.stdout);
  const stringify = JSON.stringify;
  const parse = JSON.parse;
  async function invoke() {
    let ns;
    try { ns = await import(pathToFileURL(process.argv[1]).href); }
    catch { return { failure: "import-failed" }; }
    let value;
    try {
      const common = Object.hasOwn(ns, "module.exports");
      const source = common ? ns["module.exports"] : ns;
      const direct = common && name === "default" && typeof source === "function";
      if (!direct && (source == null || !Object.hasOwn(source, name))) return { failure: "missing-export" };
      const fn = direct ? source : source[name];
      if (typeof fn !== "function") return { failure: "not-callable" };
      value = await fn(...args);
    } catch { return { failure: "threw" }; }
    try {
      const result = stringify(value, (_key, item) => {
        if (Number.isInteger(item) && !Number.isSafeInteger(item)) throw new TypeError();
        if (Object.is(item, -0)) return JSON.rawJSON("-0");
        return item;
      });
      // Reject lossy conversions such as undefined fields and NaN becoming null.
      if (result !== undefined && isDeepStrictEqual(value, parse(result))) {
        return preserve !== undefined ? { argumentsUnchanged: isDeepStrictEqual(args, parse(input)), result } : { result };
      }
    } catch {}
    return { failure: "non-json" };
  }
  write("\n" + frame + stringify(await invoke()) + "\n");
`;

export async function observeModule(
  check: ModuleCheck, work: string, signal: AbortSignal, expectedDigest?: string,
): Promise<ModuleReading> {
  validateModuleArguments(check.arguments);
  const frame = randomUUID() + " ";
  // Transport the original JSON text. Re-encoding the parsed array loses -0.
  const input = JSON.stringify({ frame, name: check.exportName, input: check.arguments, preserve: check.preserveArguments });
  const result = await runNode(check.entry, ["--input-type=module", "--eval", moduleRunner, "--", check.entry],
    input, work, signal, expectedDigest);
  const frames = result.stdout.split("\n").filter(line => line.startsWith(frame));
  if (result.exitCode || frames.length !== 1) return { failure: "no-result" };
  const reading: unknown = JSON.parse(frames[0]!.slice(frame.length));
  validateModule(reading);
  return reading;
}
