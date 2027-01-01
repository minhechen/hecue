import { isUtf8 } from "node:buffer";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, posix } from "node:path";
import { preflight } from "./preflight.ts";
import { contextKind, localLinks, manifestInfo, workspaceMembers, workspaceView, type Context } from "./workspace.ts";

type Entry = { path: string; kind: "node" | "web" | "service" | "module" };
export type RepositoryMap = {
  workspace: ReturnType<typeof workspaceView>;
  files: string[];
  writable: string[];
  entries: Entry[];
  imports: { from: string; to: string }[];
  browserBuild?: { entry: string; output: string };
  sqlite?: boolean;
  external: string[];
  scripts: string[];
  omitted: number;
  warnings: string[];
};

type Source = { text: string; bytes: number; writable: boolean };
const code = /\.[cm]?[jt]s$/;
const html = /\.html?$/;
const eligible = /\.(?:[cm]?[jt]sx?|html?|css|json|svg|txt)$/;
const privateName = /(?:^|[._-])(?:secrets?|credentials?|private|passwords?|tokens?|keys?|env|auth|config|fixtures?|holdouts?|sealed|snapshots?|generated|min|mock[s]?)(?:[._-]|$)/i;
const skipped = /^(?:node_modules|vendor|coverage|dist|build|out|target|tmp|temp|logs?|cache|__mocks__|playwright-report|test-results|package-lock.json|tsconfig.json|jsconfig.json)$/i;
const byteLimit = 220 * 1024;

// Treat ignores as exclusions only. A negated rule cannot opt a private file back in.
function exclusions(directory: string, prefix: string) {
  const rules: string[] = [];
  for (const name of [".gitignore", ".hecueignore"]) {
    const file = join(directory, name);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) throw new Error("Unreadable project ignore rules");
    const bytes = readFileSync(file);
    if (!isUtf8(bytes) || bytes.includes(0)) throw new Error("Invalid project ignore rules");
    for (const line of bytes.toString().split(/\r?\n/)) {
      const pattern = line.trim().replace(/\/$/, "");
      if (!pattern || /^[#!]/.test(pattern)) continue;
      rules.push(prefix + (pattern.includes("/") ? pattern.replace(/^\//, "") : "**/" + pattern));
    }
  }
  return rules;
}

function inventory(root: string, warnings: Set<string>) {
  if (!lstatSync(root).isDirectory()) throw new Error("Expected a project directory without links");
  const base = realpathSync(root);
  const sources = new Map<string, Source>();
  const context = new Map<string, Context>();
  const rootNames = new Set<string>();
  const names = new Set<string>();
  let scanned = 0, bytes = 0, omitted = 0;
  function walk(prefix: string, inherited: string[], parent?: Context) {
    const directory = join(base, prefix);
    // A custom task home can be inside the project. Old snapshots, proposal
    // copies and private evidence must never become candidate sources.
    if (lstatSync(join(directory, "state.sqlite"), { throwIfNoEntry: false })?.isFile() &&
        lstatSync(join(directory, "input"), { throwIfNoEntry: false })?.isDirectory()) {
      omitted++;
      return;
    }
    const rules = [...inherited, ...exclusions(directory, prefix)];
    for (const name of readdirSync(directory).sort()) {
      if (++scanned > 10000 || bytes >= 16 * 1024 * 1024) {
        warnings.add("Inventory limit reached. Select a smaller project root.");
        break;
      }
      if (!prefix) rootNames.add(name);
      const path = prefix + name;
      if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(name) || path.length > 240 || privateName.test(name) ||
          skipped.test(name) || rules.some(pattern => posix.matchesGlob(path, pattern))) {
        omitted++;
        continue;
      }
      const file = join(base, path);
      const stat = lstatSync(file);
      const kind = parent ?? contextKind(name);
      if (stat.isDirectory()) {
        walk(path + "/", rules, kind);
        continue;
      }
      if (kind) {
        if (stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= byteLimit &&
            /\.(?:[cm]?[jt]sx?|html?|mdx?|rst|txt)$/i.test(path) && realpathSync(file) === file) context.set(path, kind);
        else omitted++;
        continue;
      }
      if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > byteLimit || !eligible.test(name) ||
          names.has(path.toLowerCase()) || realpathSync(file) !== file) {
        omitted++;
        continue;
      }
      const data = readFileSync(file);
      bytes += data.length;
      if (data.length !== stat.size || !isUtf8(data) || data.includes(0)) {
        omitted++;
        continue;
      }
      names.add(path.toLowerCase());
      sources.set(path, { text: data.toString(), bytes: data.length,
        writable: Boolean(stat.mode & 0o200) && /\.(?:[cm]?[jt]sx?|html?|css)$/.test(name) && !/\.d\.[cm]?ts$/.test(name) });
    }
  }
  walk("", []);
  return { sources, omitted, context, rootNames };
}

function localName(from: string, specifier: string) {
  const name = specifier.split(/[?#]/)[0]!;
  return name.startsWith("/") ? posix.normalize(name).slice(1) : posix.join(posix.dirname(from), name);
}

function resolve(sources: Map<string, Source>, from: string, specifier: string, nativeRequire = false) {
  const path = localName(from, specifier);
  const files = [path, path.replace(/\.([cm]?)js$/, ".$1ts"), path.replace(/\.jsx?$/, ".tsx")];
  if (!posix.extname(path)) {
    // An unbundled require("./x") reads x.js or x.json ahead of a
    // directory entry. A neighbouring TypeScript source is not equivalent.
    if (nativeRequire) files.push(path + ".js", path + ".json", path + "/index.js", path + "/index.json");
    for (const stem of [path, path + "/index"]) {
      for (const ext of [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".html"]) {
        files.push(stem + ext);
      }
    }
  }
  return files.find(candidate => sources.has(candidate));
}

type Reference = { name: string; kind: "file" | "module" | "page"; require?: boolean };
// Static references are hints. Never import source, run package scripts or evaluate templates.
function references(path: string, text: string): Reference[] {
  const result: Reference[] = [];
  function collect(regex: RegExp, kind: Reference["kind"]) {
    for (const match of text.matchAll(regex)) {
      const name = match[1];
      if (name && !/^(?:data:|#)/i.test(name)) result.push({ name, kind });
      if (result.length > 256) break;
    }
  }
  if (html.test(path)) {
    text = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<script\b[^>]*\snomodule(?:\s[^>]*)?>[\s\S]*?<\/script\s*>/gi, "");
    collect(/<(?:script|link|img|source)\b[^>]*?\s(?:src|href)\s*=\s*["']?([^\s"'>]+)/gi, "file");
  }
  if (html.test(path) || path.endsWith(".css")) {
    // Embedded scripts can also contain createObjectURL() and revokeObjectURL().
    collect(/(?:@import\s+|\burl\(\s*)["']?([^\s"'();]+)/gi, "file");
  }
  if (html.test(path) || /\.[cm]?[jt]sx?$/.test(path)) {
    if (html.test(path)) text = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)].map(m => m[1]).join("\n");
    if (/\bfetch\s*\(/.test(text)) {
      const script = endpointCode(text);
      const variables = new Map(Array.from(script.matchAll(/\bconst\s+([\w$]+)\s*=\s*"(\/[\w./-]+)"/g), m => [m[1], m[2]]));
      for (const m of script.matchAll(/\bfetch\s*\(\s*([\w$]+)\s*[,)]/g)) {
        const name = variables.get(m[1]);
        if (name) result.push({ name, kind: "page" });
        if (result.length > 256) break;
      }
    }
    // Skip comments and unrelated string literals before matching static references.
    const token = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(["'\x60])(?:\\[\s\S]|(?!\1)[^\\])*\1|\b(import\s*(?:\(\s*)?|from\s*|(?:fetch|require|new\s+URL)\s*\(\s*)["']([^'"\r\n]+)["']/g;
    for (const match of text.matchAll(token)) {
      if (match[3]) result.push({ name: match[3], kind: match[2]!.startsWith("fetch") ? "page" : "module",
        require: match[2]!.startsWith("require") });
      if (result.length > 256) break;
    }
  }
  return result;
}

function packages(sources: Map<string, Source>, warnings: Set<string>) {
  const manifests: ReturnType<typeof manifestInfo>[] = [];
  let workspaces: unknown;
  const entrypoints = new Map<string, number>();
  const scripts = new Map<string, string[]>();
  const outputs = new Map<string, string>();
  for (const [path, file] of sources) {
    if (posix.basename(path) !== "package.json") continue;
    const add = (raw: unknown, score: number) => {
      if (typeof raw !== "string") return;
      const entry = resolve(sources, path, raw);
      if (entry) entrypoints.set(entry, Math.max(entrypoints.get(entry) ?? 0, score));
    };
    try {
      const pkg = JSON.parse(file.text);
      if (path === "package.json") workspaces = pkg.workspaces;
      const manifest = manifestInfo(path, pkg, raw => resolve(sources, path, raw));
      manifests.push(manifest);
      for (const {entry} of manifest.exports) entrypoints.set(entry, 2);
      add(pkg.main, 2);
      add(pkg.module, 2);
      if (typeof pkg.bin === "string") add(pkg.bin, 7);
      else for (const value of Object.values(pkg.bin ?? {})) add(value, 7);
      const names = Object.keys(pkg.scripts ?? {}).filter(name => /^[\w:-]{1,64}$/.test(name));
      scripts.set(path, names);
      for (const name of names.filter(name => /^(?:start|dev|serve|build)$/.test(name))) {
        const script = pkg.scripts[name];
        if (typeof script !== "string") continue;
        const inputs = [...script.matchAll(/(?:^|\s)["']?([\w.\/-]+\.[cm]?[jt]sx?)\b/g)];
        for (const m of inputs) add(m[1], 5);
        const output = script.match(/\besbuild\s+[^&|;]*?--outfile[= ]["']?([\w.\/-]+\.[cm]?js)\b/)?.[1];
        if (!output) continue;
        const input = inputs.find(m => m[1] !== output)?.[1];
        const entry = input && resolve(sources, path, input);
        const target = localName(path, output);
        if (entry && /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/.test(target) && target.length <= 240) {
          outputs.set(target, entry);
        }
      }
    } catch {
      warnings.add("Invalid package metadata. Check the inferred entry point.");
    }
  }
  workspaceMembers(manifests, workspaces);
  return { entrypoints, scripts, outputs, manifests };
}

function words(text: string) {
  return new Set(text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z0-9]{3,}/g));
}

const hints = {
  module: /\b(library|function|export|package|module)\b|\u51fd\u6570|\u6a21\u5757/i,
  node: /\b(cli|terminal|stdin|stdout|argv|command.line)\b|\u547d\u4ee4\u884c|\u7ec8\u7aef/i,
  web: /\b(web|browser|page|website|button|form|screen|html|ui)\b|\u7f51\u9875|\u6309\u94ae|\u9875\u9762/i,
  service: /\b(api|http|sqlite|database|server|service|backend|endpoint|rest)\b|\u63a5\u53e3|\u6570\u636e\u5e93|\u540e\u7aef|\u670d\u52a1/i,
};

// A page that saves account settings may identify a service only by its
// endpoint. Consider one matching SQLite listener for an explicit cross-
// session Web request. A local preference or a generic save is insufficient.
function asksForAccountSave(request: string) {
  return hints.web.test(request) &&
    !/\b(?:never|without|do not|don['’]t|local only|only locally)\b|\u4e0d\u8981|\u7981\u6b62|\u4ec5\u672c\u5730/i.test(request) &&
    /\b(?:save|saving|keep|remember|persist\w*)\b|\u4fdd\u5b58|\u4fdd\u7559|\u6301\u4e45/i.test(request) &&
    /\b(?:account|profile|(?:sign|log)[ -]?in)\b|\u8d26\u6237|\u8d26\u53f7|\u767b\u5f55/i.test(request) &&
    /\b(?:fresh|new|across|another) (?:browser )?sessions?\b|\b(?:log|sign)[ -]?(?:back )?in again\b|\u91cd\u65b0\u767b\u5f55|\u8de8\u4f1a\u8bdd/i.test(request);
}

// Keep literal paths and the SQLite import. Strip comments and unrelated strings.
function endpointCode(text: string) {
  return text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|(["'\x60])(?:\\[\s\S]|(?!\1)[^\\])*\1/g,
    (token, quote: string | undefined) => quote && /^(?:\/[\w./-]{1,240}|node:sqlite)$/.test(token.slice(1, -1))
      ? JSON.stringify(token.slice(1, -1)) : " ");
}

function accountPaths(service: string) {
  const server = endpointCode(service);
  if (!server.includes('"node:sqlite"') || !/\.listen\s*\(/.test(server)) return new Set<string>();
  return new Set(Array.from(server.matchAll(/"(\/[\w./-]+)"/g), m => m[1]!));
}

// A file named in the request takes priority over keyword scores. Keep
// unavailable paths out of diagnostics, including private and ignored names.
function requestedPaths(request: string, sources: Map<string, Source>, rootNames: Set<string>, blockers: Set<string>) {
  const named = new Set<string>();
  const tokens = request.replace(/\b[a-z]+:\/\/\S+/gi, " ").split(/[^\w./-]+/);
  for (const token of tokens) {
    const path = token.replace(/^\.\//, "").replace(/\.$/, "");
    if (sources.has(path)) {
      named.add(path);
      continue;
    }
    if (!/\.(?:[cm]?[jt]sx?|html?|css)$/.test(path)) continue;
    if (token.includes("/") || rootNames.has(path)) {
      blockers.add("A requested source path is unavailable. Check the project root, path and exclusions.");
      continue;
    }
    const matches = [...sources.keys()].filter(file => posix.basename(file) === path);
    // A bare filename can be just as explicit as ./file.js. Keep common runtime
    // and framework names in prose usable when there is no such source.
    if (!matches.length && !/^(?:node|next|nuxt|vue|express|three)\.js$/i.test(path)) {
      blockers.add("A requested source path is unavailable. Check the project root, path and exclusions.");
    }
    if (matches.length === 1) named.add(matches[0]!);
    if (matches.length > 1) blockers.add("Several files share a requested name. Give a project-relative path.");
  }
  return named;
}

// Pick entry points by intent and source signals. Bound selection by the full dependency
// closure of those roots rather than sampling unrelated files in alphabetical order.
export function discover(root: string, request: string): RepositoryMap {
  if (!request.trim() || request.length > 4096) throw new Error("Invalid project request");
  const warnings = new Set<string>();
  const { sources, omitted, context, rootNames } = inventory(root, warnings);
  const { entrypoints, scripts, outputs, manifests } = packages(sources, warnings);
  const blockers = new Set<string>();
  const namedPaths = requestedPaths(request, sources, rootNames, blockers);
  const terms = words(request);
  const candidates: (Entry & { score: number; named: boolean })[] = [];
  const refs = new Map<string, Reference[]>();
  const importers = new Map<string, Set<string>>();
  const owners = new Set<string>();
  for (const [path, source] of sources) {
    if (namedPaths.has(path)) owners.add(path);
    const links = references(path, source.text);
    refs.set(path, links);
    for (const link of links) {
      if (link.kind === "module" && !link.name.startsWith(".")) continue;
      const file = outputs.get(localName(path, link.name)) ?? resolve(sources, path, link.name,
        link.require && /\.[cm]?js$/.test(path));
      if (!file) continue;
      const parents = importers.get(file) ?? new Set<string>();
      parents.add(path);
      importers.set(file, parents);
    }
  }
  // A request can name a deeply imported library. Follow the reverse graph to
  // find the runnable surface that exercises it. A set breaks dependency cycles.
  for (const path of owners) {
    for (const parent of importers.get(path) ?? []) owners.add(parent);
  }
  const links = localLinks(manifests, refs);
  const exports = new Set(manifests.flatMap(m => m.exports.map(e => e.entry)));
  for (const [path, source] of sources) {
    if (!html.test(path) && (!code.test(path) || /\.d\.[cm]?ts$/.test(path))) continue;
    const body = source.text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|(["'\x60])(?:\\[\s\S]|(?!\1)[^\\])*\1/g, " ");
    const listener = /\.listen\s*\(|\bHECUE_SOCKET\b/.test(body);
    const cli = /\bprocess\.(?:argv|stdin|stdout)\b|^#!.*node/.test(body) || /(?:^|\/)(?:cli\.|bin\/)/.test(path);
    const exported = /\b(?:export\s+(?:default\b|(?:async\s+)?function\b|const\b|\{)|module\.exports\b|exports\.[\w$]+)/.test(body);
    const service = listener || /\bcreateServer\s*\(/.test(body)
      || (!exported && !cli && /(?:^|\/)(?:service|server|api|handler)\./i.test(path))
      || (hints.service.test(request) && /node:http/.test(source.text));
    const kind = html.test(path) ? "web" : service ? "service" : exported && !cli ? "module" : "node";
    const named = namedPaths.has(path);
    // A public export can also be a dependency of another named entry.
    // Keep internal implementation references on their owning surface.
    const directExport = kind === "module" && named && (hints.module.test(request) ||
      [...(importers.get(path) ?? [])].some(parent => exports.has(parent)));
    if (kind !== "web" && importers.has(path) && !entrypoints.has(path) && !listener && !cli && !directExport) continue;
    let score = named ? 100 : owners.has(path) ? 50 : 0;
    score += (hints[kind].test(request) ? 16 : 0) + (entrypoints.get(path) ?? 0);
    score += kind === "service" ? (listener ? 10 : 6) : kind === "web" ? (posix.basename(path) === "index.html" ? 9 : 6) : cli ? 7 : 0;
    const pathTerms = words(path);
    const codeTerms = words(source.text.slice(0, 16384));
    for (const word of terms) {
      if (pathTerms.has(word)) score += 3;
      else if (codeTerms.has(word)) score += 1;
    }
    candidates.push({ path, kind, score, named });
  }
  candidates.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path, "en"));
  const indirect = new Set(namedPaths);
  for (const candidate of candidates) if (candidate.named) indirect.delete(candidate.path);
  for (const path of indirect) {
    for (const parent of importers.get(path) ?? []) indirect.add(parent);
  }
  const entries: Entry[] = [];
  const selected = new Set<string>();
  const external = new Set<string>();
  const imports: RepositoryMap["imports"] = [];
  const edges = new Set<string>();
  const scriptNames = new Set<string>();
  let total = 0;
  let sqlite = false;
  let browserBuild: RepositoryMap["browserBuild"];
  const pair = asksForAccountSave(request);
  const webEndpoints = new Set<string>();
  const soleService = pair && candidates.filter(c => c.kind === "service").length === 1;
  function coversEndpoints(path: string) {
    const paths = accountPaths(sources.get(path)!.text);
    return webEndpoints.size > 0 && [...webEndpoints].every(name => paths.has(name));
  }
  function include(path: string) {
    if (selected.has(path)) return true;
    const source = sources.get(path)!;
    if (selected.size >= 64 || total + source.bytes > byteLimit) {
      warnings.add("Selection limit reached. Some required inputs may be absent.");
      return false;
    }
    total += source.bytes;
    selected.add(path);
    for (const script of scripts.get(path) ?? []) scriptNames.add(script);
    return true;
  }
  for (const { path, kind, named, score } of candidates) {
    if (!named && ((namedPaths.size && !indirect.has(path)) ||
        (entries.length && (!hints[kind].test(request) || entries.some(e => e.kind === kind))))) {
      if (kind !== "service" || !soleService || entries.length !== 1 || entries[0]!.kind !== "web" ||
          !coversEndpoints(path)) continue;
      warnings.add("A matching account service was selected. Review its scope before sharing files.");
    }
    if (!named && candidates.some(other => other.path !== path && other.kind === kind && other.score === score &&
        (!namedPaths.size || indirect.has(other.path)))) {
      blockers.add("Several entries match the same request. Name the entry using a project-relative path.");
    }
    if (!include(path)) break;
    entries.push({ path, kind });
    const queue = new Set([path]);
    for (const from of queue) {
      for (let dir = posix.dirname(from); ; dir = posix.dirname(dir)) {
        const metadata = posix.join(dir, "package.json");
        if (sources.has(metadata)) { include(metadata); break; }
        if (dir === ".") break;
      }
      const text = sources.get(from)!.text;
      if (/node:sqlite|\b(?:DatabaseSync|HECUE_DB)\b/.test(text)) {
        sqlite = true;
        warnings.add("SQLite use detected. Verify persisted state independently.");
      }
      if (/\b(?:require|import)\s*\(\s*[^\s"']/.test(text)) warnings.add("Dynamic imports may require additional files.");
      const links = refs.get(from)!;
      if (links.length > 256) warnings.add("Dependency scan limit reached.");
      for (const { name, kind: type, require } of links) {
        if (isBuiltin(name)) continue;
        if (type === "module" && !name.startsWith(".") && !name.startsWith("/")) {
          const pkg = name.match(/^(@[\w.-]+\/[\w.-]+|[\w.-]+)(?:\/|$)/)?.[1];
          if (pkg && pkg.length < 100) external.add(pkg);
          else warnings.add("Unresolved external dependency.");
          continue;
        }
        const relativeTo = type === "page" ? path : from;
        const output = localName(relativeTo, name);
        const entry = outputs.get(output);
        const to = entry ?? resolve(sources, relativeTo, name,
          require && kind !== "web" && /\.[cm]?js$/.test(path));
        if (!to) {
          warnings.add("Unresolved local or remote dependencies. Review the proposed scope.");
          if (kind === "web" && type === "page") webEndpoints.add(name);
          if (kind === "web" && type === "file") {
            blockers.add("A required local dependency of the page is unavailable offline. Include the resource or use a self-contained page.");
          }
          continue;
        }
        if (!include(to)) continue;
        const edge = from + ":" + to;
        if (!edges.has(edge)) {
          edges.add(edge);
          imports.push({ from, to });
        }
        queue.add(to);
      }
    }
  }
  if (external.size) warnings.add("External packages are referenced. No dependencies were installed.");
  for (const [output, entry] of outputs) {
    if (selected.has(entry) && !selected.has(output) && entries.some(e => e.kind === "web")) {
      browserBuild ??= { entry, output };
      warnings.add("Suggested esbuild entry " + entry + " with output " + output + ".");
    }
  }
  const files = [...selected];
  const writable = files.filter(path => sources.get(path)!.writable);
  if ([...namedPaths].some(path => !selected.has(path))) {
    blockers.add("A named file has no selected entry. Specify a runnable project entry or supply explicit checks.");
  }
  const members = manifests.filter(m => m.workspace);
  if (members.length && ![...namedPaths].some(path => selected.has(path) && (code.test(path) || html.test(path))) && candidates.length > 1) {
    blockers.add("Several workspace entries are possible. Name an entry file or select a single package root.");
  }
  if (links.some(link => selected.has(link.from))) {
    blockers.add("A workspace package import is mapped locally. The isolated runner needs a self-contained entry with relative imports.");
  }
  if (webEndpoints.size && !entries.some(e => e.kind === "service" && coversEndpoints(e.path))) {
    blockers.add("A browser request has no local response. Include the data or select a supported service observer.");
  }
  if (pair && entries.some(e => e.kind === "web") && !entries.some(e => e.kind === "service")) {
    warnings.add("No matching account service selected. A page alone cannot verify the persisted account.");
  }
  if (writable.length > 32) warnings.add("Write scope limited to the first 32 source files.");
  if (!entries.length || !writable.length) warnings.add("No editable project entry found.");
  if (external.size > 512 || scriptNames.size > 512) warnings.add("Package metadata listing truncated.");
  for (const warning of warnings) if (/^(?:Inventory limit|Selection limit|Dependency scan limit|Unresolved external)/.test(warning)) {
    blockers.add(warning);
  }
  if (entries.length && !blockers.size && !external.size) {
    try {
      preflight({ entries, ...(browserBuild && { browserBuild }) },
        files.map(path => ({ path, content: sources.get(path)!.text })));
    } catch (error) {
      blockers.add(error instanceof Error ? error.message : "Could not validate required local dependencies.");
    }
  }
  for (const reason of blockers) warnings.add(reason);
  const workspace = workspaceView(manifests, links, candidates, context, selected, omitted, sources.size, [...blockers]);
  return { workspace, files, writable: writable.slice(0, 32), entries, imports, ...(browserBuild && { browserBuild }),
    ...(sqlite && { sqlite }), external: [...external].sort().slice(0, 512),
    scripts: [...scriptNames].sort().slice(0, 512), omitted: omitted + context.size + sources.size - selected.size, warnings: [...warnings] };
}
