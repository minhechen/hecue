import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix, resolve, sep } from "node:path";
import { context, transform, version, type Loader, type Message, type Plugin } from "esbuild";
import type { ProjectBuild } from "@hecue/contracts";
import { sha } from "../runtime/evidence.ts";
import { selected } from "./files.ts";

export const buildVersion = "0.27.4";

export type BuildReading = {
  ok: boolean;
  version: string;
  output: string;
  sha256: string | null;
  errors: string[];
};

export function judgeBuild(spec: ProjectBuild, reading: unknown): boolean {
  if (!reading || typeof reading !== "object" || Array.isArray(reading) ||
      Object.keys(reading).sort().join() !== "errors,ok,output,sha256,version") throw new Error("Invalid build reading");
  const value = reading as BuildReading;
  if (typeof value.ok !== "boolean" || value.version !== buildVersion || value.output !== spec.output ||
      !Array.isArray(value.errors) || value.errors.length > 8 ||
      value.errors.some(error => typeof error !== "string" || !error.trim() || error.length > 512) ||
      (value.ok ? value.errors.length !== 0 || typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)
        : value.errors.length === 0 || value.sha256 !== null)) throw new Error("Invalid build reading");
  return value.ok;
}

const loaders = new Map<string, Loader>([
  [".ts", "ts"], [".tsx", "tsx"], [".mts", "ts"], [".cts", "ts"],
  [".js", "js"], [".jsx", "jsx"], [".mjs", "js"], [".cjs", "js"], [".json", "json"],
]);
const pathPattern = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;
function validate(spec: ProjectBuild, files: readonly string[]) {
  const names = files.map(file => file.toLowerCase());
  const out = spec.output.toLowerCase();
  if (new Set(names).size !== names.length || !files.includes(spec.entry) ||
      !loaders.has(posix.extname(spec.entry)) || spec.entry.endsWith(".json") ||
      [...files, spec.output].some(file => !pathPattern.test(file) || file.length > 240 ||
        /(^|\/)node_modules(\/|$)/i.test(file)) ||
      names.some(name => name === out || out.startsWith(name + "/") || name.startsWith(out + "/")) ||
      (spec.platform === "node" ? !["cjs", "esm"].includes(spec.format)
        : spec.platform !== "browser" || !["iife", "esm"].includes(spec.format)) ||
      !(out.endsWith(".js") || (spec.format === "cjs" && out.endsWith(".cjs")) ||
        (spec.format === "esm" && out.endsWith(".mjs")))) {
    throw new Error("Unsupported build input, format or output path");
  }
}

function resolveLocal(sources: Map<string, string>, importer: string, path: string) {
  if (!/^\.{1,2}\//.test(path)) return;
  const base = posix.join(posix.dirname(importer), path);
  if (!pathPattern.test(base)) return;
  if (sources.has(base)) return base;
  // TypeScript projects often use the emitted .js suffix in source imports.
  const suffix = posix.extname(base);
  if (suffix) {
    const fallback = suffix === ".js" ? [".ts", ".tsx"] : suffix === ".mjs" ? [".mts"] : suffix === ".cjs" ? [".cts"] : [];
    return fallback.map(ext => base.slice(0, -suffix.length) + ext).find(name => sources.has(name));
  }
  for (const stem of [base, base + "/index"]) {
    for (const ext of loaders.keys()) if (sources.has(stem + ext)) return stem + ext;
  }
}

// Computed import and require expressions can cause a filesystem glob before
// plugin resolution. Parse each reachable module without bundling or file I/O
// and reject these expressions before passing the module to the bundler.
async function parseImports(path: string, contents: string, loader: Loader) {
  if (loader === "json") return [];
  try {
    await transform(contents, {
      loader, sourcefile: path, tsconfigRaw: {}, format: "cjs", logLevel: "silent",
      logOverride: { "unsupported-require-call": "error", "unsupported-dynamic-import": "error" },
    });
    return [];
  } catch (error) {
    if (!(error instanceof Error) || !("errors" in error) || !Array.isArray(error.errors) || !error.errors.length) {
      throw error;
    }
    // Only the import analysis uses CJS. The real target decides whether
    // top-level await is legal. Never substitute the transformed code.
    return (error.errors as Message[]).filter(item =>
      !item.text.startsWith("Top-level await is currently not supported with the \"cjs\""));
  }
}

// Every resolution returns a virtual source, an approved builtin or an error.
// Never fall back to host module resolution, project scripts or installed plugins.
function resolver(spec: ProjectBuild, sources: Map<string, string>, cwd: string): Plugin {
  const namespace = "project";
  return {
    name: "selected-files",
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        if (args.kind === "entry-point") return { path: spec.entry, namespace };
        if (spec.platform === "node" && isBuiltin(args.path)) return { path: args.path, external: true };
        const path = resolveLocal(sources, args.importer, args.path);
        if (!path || !loaders.has(posix.extname(path))) {
          return { errors: [{ text: "Unsupported or unselected import " + args.path }] };
        }
        return { path, namespace };
      });
      build.onLoad({ filter: /.*/, namespace }, async ({ path }) => {
        const contents = sources.get(path)!;
        const loader = loaders.get(posix.extname(path))!;
        const errors = await parseImports(path, contents, loader);
        return errors.length ? { errors } : { contents, loader, resolveDir: cwd };
      });
    },
  };
}

function diagnostics(errors: Message[]) {
  return errors.map(({ location, text }) => {
    const prefix = location ? location.file + ":" + location.line + ":" + location.column + " " : "";
    return (prefix + text).replace(/[\r\n\t]/g, " ").slice(0, 512);
  }).sort().slice(0, 8);
}

async function compile(spec: ProjectBuild, sources: Map<string, string>, cwd: string, signal: AbortSignal) {
  const ctx = await context({
    absWorkingDir: cwd, entryPoints: [spec.entry], outfile: spec.output,
    platform: spec.platform, format: spec.format, target: spec.platform === "node" ? "node24" : "chrome149",
    bundle: true, write: false, tsconfigRaw: {}, logLevel: "silent", plugins: [resolver(spec, sources, cwd)],
  });
  const cancel = () => { void ctx.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    const result = await ctx.rebuild();
    if (result.outputFiles.length !== 1 || result.outputFiles[0]!.contents.length > 8 * 1024 * 1024) {
      throw new Error("Build did not produce one bounded executable");
    }
    if (!result.outputFiles[0]!.contents.length) return ["The entry emitted no JavaScript."];
    return result.outputFiles[0]!.contents;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && "errors" in error && Array.isArray(error.errors) && error.errors.length &&
        error.errors.every(item => item.location && !item.detail)) return diagnostics(error.errors);
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    await ctx.dispose();
  }
}

export async function buildProject(spec: ProjectBuild, work: string, files: readonly string[],
                                   destination: string, signal: AbortSignal): Promise<BuildReading> {
  signal.throwIfAborted();
  if (version !== buildVersion) throw new Error("Build environment drift");
  validate(spec, files);
  const target = resolve(destination);
  const dest = join(realpathSync(dirname(target)), basename(target));
  const root = realpathSync(work);
  if (dest === root || dest.startsWith(root + sep)) throw new Error("Build destination overlaps input");
  if (lstatSync(dest, { throwIfNoEntry: false })) throw new Error("Build requires a new destination");
  const inputs = selected(work, files);
  const sources = new Map(inputs.map(({ path, content }) => [path, content]));
  const cwd = mkdtempSync(join(tmpdir(), "hecue-build-"));
  let result;
  try {
    result = await compile(spec, sources, cwd, signal);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
  signal.throwIfAborted();
  const base = { version, output: spec.output };
  if (Array.isArray(result)) return { ...base, ok: false, errors: result, sha256: null };

  // Publish the exact source bytes given to the compiler, never a second read.
  const stage = mkdtempSync(join(dirname(dest), ".hecue-output-"));
  try {
    for (const { path, content, mode } of inputs) {
      const file = join(stage, path);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, content, { flag: "wx", mode: 0o600 });
      chmodSync(file, mode);
    }
    const output = join(stage, spec.output);
    mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
    writeFileSync(output, result, { flag: "wx", mode: 0o600 });
    if (lstatSync(dest, { throwIfNoEntry: false })) throw new Error("Build requires a new destination");
    renameSync(stage, dest);
  } finally { rmSync(stage, { recursive: true, force: true }); }
  return { ...base, ok: true, sha256: sha(Buffer.from(result)), errors: [] };
}
