import { posix } from "node:path";
import { transformSync, type Loader } from "esbuild";
import type { Intent } from "@hecue/contracts";

type File = { path: string; content: string };
const script = /\.[cm]?[jt]sx?$/;
const unsupported = /\.(?:[cm]?tsx?|jsx)$/;
const literals = /(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g;

// Parse in memory. Never run code, package scripts or the project configuration.
// Leave syntax failures to the compiler, which can return a measured violation.
function javascript(path: string, text: string) {
  const loader = posix.extname(path).slice(1).replace(/^[cm]/, "") as Loader;
  try { return transformSync(text, { loader, legalComments: "none", logLevel: "silent" }).code; }
  catch (error) {
    if (error instanceof Error && "errors" in error) return "";
    throw error;
  }
}

// Only unconditional module declarations and obvious top-level requires are
// mandatory. In particular, a caught require or dynamic import may be optional.
function required(code: string) {
  const refs: { name: string; commonJS: boolean }[] = [];
  for (const line of code.replace(literals, text => text.includes("\n") ? "STRING" : text).split("\n")) {
    const match = /^(?:import (?:.*? from )?|export (?:\{[^}]*\}|\*(?: as [\w$]+)?) from )["']((?:\.{1,2})?\/[^"'\\]+)["']/.exec(line)
      ?? /^(?:(?:const|let|var) [^=]+ = |module\.exports = |console\.log\()?require\(["'](\.{1,2}\/[^"'\\]+)["']\)/.exec(line);
    if (match) refs.push({ name: match[1]!, commonJS: !/^(?:import|export) /.test(line) });
  }
  return refs;
}

function fixedListener(code: string) {
  // esbuild may print a constant such as 3000 as 3e3. Ignore strings and
  // comments, callbacks defined for later use, and socket-capable fallbacks.
  const body = code.replace(literals, "STRING");
  if (/\bHECUE_SOCKET\b/.test(body) || !/\b(?:createServer|Server)\b|\b(?:app|server|http)\.listen\(/.test(body)) return false;
  const numbers = new Set([...body.matchAll(/^const ([\w$]+) = \d+(?:e\+?\d+)?;/gm)].map(m => m[1]));
  for (const line of body.split("\n")) {
    if (/^\s|^(?:if|function|export)\b/.test(line) ||
        /^(?:const|let|var) [\w$]+ = (?:async )?(?:\([^)]*\)|[\w$]+) =>/.test(line)) continue;
    const arg = /\.listen\(\s*([^,)]+)/.exec(line)?.[1];
    if (!arg) continue;
    if (numbers.has(arg) || /^(?:\{\s*port:\s*)?\d+(?:e\+?\d+)?(?:\s*\})?$/.test(arg) ||
        /^(?:Number|parseInt)\(process\.env\.PORT\b/.test(arg)) return true;
  }
  return false;
}

// Validate every proposed entry, including secondary programs. Never import
// the project or run its scripts. Optional imports remain advisory.
export function preflight(intent: Pick<Intent, "entries" | "browserBuild">, files: readonly File[]) {
  const sources = new Map(files.map(file => [file.path, file.content]));
  for (const entry of intent.entries) checkEntry(entry, intent.browserBuild, sources);
}

function checkEntry(entry: Intent["entries"][number], build: Intent["browserBuild"], sources: Map<string, string>) {
  const browser = entry.kind === "web";
  const queue = new Set<string>();
  function link(from: string, reference: string, bundled: boolean, commonJS = false) {
    if (/^(?:[a-z]+:|\/\/|#)/i.test(reference)) return;
    const name = reference.split(/[?#]/)[0]!;
    const target = name.startsWith("/") ? posix.normalize(name).slice(1) : posix.join(posix.dirname(from), name);
    if (browser && build && build.output === target) {
      queue.add(build.entry);
      return;
    }
    if (browser && !bundled && unsupported.test(target)) {
      throw new Error("A direct TypeScript or JSX script requires a browser build with a JavaScript output.");
    }
    const candidates = [target];
    if (bundled) {
      candidates.push(target.replace(/\.([cm]?)js$/, ".$1ts"), target.replace(/\.jsx?$/, ".tsx"));
      for (const suffix of ["js", "ts", "mjs", "cjs", "jsx", "tsx", "mts", "cts", "json"]) {
        candidates.push(target + "." + suffix, target + "/index." + suffix);
      }
    } else if (commonJS && !browser) {
      // Only bundled code may substitute an emitted JS path with TS.
      // Native ESM needs an exact path. Native require has JS/JSON fallbacks.
      candidates.push(target + ".js", target + ".json", target + "/index.js", target + "/index.json");
    }
    const resolved = candidates.find(path => sources.has(path));
    if (!resolved) throw new Error("Missing required local dependency of " + from + ". Review the selected files.");
    if (script.test(resolved)) queue.add(resolved);
  }
  if (browser) {
    const html = sources.get(entry.path)!.replace(/<!--[\s\S]*?-->/g, "");
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi)) {
      const attrs = match[1]!;
      if (/\snomodule(?:\s|=|$)/i.test(attrs)) continue;
      const type = /\stype\s*=\s*["']?([^\s"'>]+)/i.exec(attrs)?.[1];
      if (type && !/^(?:module|(?:text|application)\/(?:java|ecma)script)$/i.test(type)) continue;
      const src = /\ssrc\s*=\s*["']?([^\s"'>]+)/i.exec(attrs)?.[1];
      if (src) link(entry.path, src, false);
      else if (type === "module") {
        for (const { name } of required(javascript("inline.js", match[2]!))) link(entry.path, name, false);
      }
    }
  } else queue.add(entry.path);
  for (const path of queue) {
    const code = javascript(path, sources.get(path)!);
    if (entry.kind === "service" && path === entry.path && fixedListener(code)) {
      throw new Error("A fixed TCP listener cannot be observed. Use process.env.HECUE_SOCKET for this local service.");
    }
    const bundled = browser ? Boolean(build) : /\.[cm]?ts$/.test(entry.path);
    for (const { name, commonJS } of required(code)) link(path, name, bundled, commonJS);
  }
}
