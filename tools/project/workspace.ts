import { posix } from "node:path";

type Manifest = {
  path: string;
  name?: string;
  workspace: boolean;
  exports: { specifier: string; entry: string }[];
};
type Link = { from: string; manifest: string; to: string };
type Entry = { path: string; kind: "node" | "web" | "service" | "module" };
export type Context = "test" | "documentation" | "observer";

// Context files are indexed by path alone. Exclusion rules run before this
// classification. Neither their contents nor these names enter a model request.
export function contextKind(name: string): Context | undefined {
  if (/(?:^|[._-])(?:tests?|specs?|e2e)(?:[._-]|$)/i.test(name)) return "test";
  if (/^(?:docs?|documentation)$/i.test(name) || /\.(?:mdx?|rst)$/i.test(name)) return "documentation";
  if (/^(?:observers?|checks?|evaluators?)$/i.test(name) ||
      /^(?:check-|observe-|verify-).+\.[cm]?[jt]s$|\.(?:observer|check)\.[cm]?[jt]s$/i.test(name)) return "observer";
}

const namePattern = /^(?:@[A-Za-z0-9_-][\w.-]*\/)?[A-Za-z0-9_-][\w.-]{0,99}$/;

// Record exact subpaths and conditional targets without guessing a runtime
// condition, traversing node_modules, or promoting a path to executable scope.
export function manifestInfo(path: string, raw: unknown, resolve: (name: string) => string | undefined): Manifest {
  const pkg = raw as Record<string, unknown>;
  const name = typeof pkg.name === "string" && pkg.name.length <= 160 && namePattern.test(pkg.name) ? pkg.name : undefined;
  const exports: Manifest["exports"] = [];
  function target(value: unknown, subpath: string, depth = 0) {
    if (depth > 6 || exports.length >= 32) return;
    if (typeof value === "string") {
      if (value.startsWith("/") || value.includes("..") || /[*\\]/.test(value)) return;
      const entry = resolve(value);
      const specifier = (name ?? ".") + subpath;
      if (entry && !exports.some(e => e.entry === entry && e.specifier === specifier)) exports.push({ specifier, entry });
    } else if (value && typeof value === "object") {
      for (const [key, branch] of Object.entries(value)) {
        if (key === "types") continue;
        if (key.startsWith(".")) {
          if (depth === 0 && /^\.(?:\/[\w-][\w.-]*)*$/.test(key) && key.length <= 128) target(branch, key.slice(1), 1);
        } else target(branch, subpath, depth + 1);
      }
    }
  }
  if (pkg.exports !== undefined) target(pkg.exports, "");
  else {
    target(pkg.main, "");
    target(pkg.module, "");
    if (!exports.length) target("./index", "");
  }
  return { path, ...(name && { name }), workspace: false, exports };
}

export function workspaceMembers(manifests: Manifest[], workspaces: unknown) {
  const patterns = Array.isArray(workspaces) ? workspaces :
    (workspaces as { packages?: unknown } | null)?.packages;
  if (!Array.isArray(patterns)) return;
  const rules = patterns.filter((s): s is string => typeof s === "string" && s.length <= 160 &&
    /^(?:\.\/)?[\w*/.-]+$/.test(s) && !s.includes("..")).slice(0, 128);
  for (const pkg of manifests) {
    const dir = posix.dirname(pkg.path);
    pkg.workspace = dir !== "." && rules.some(rule => posix.matchesGlob(dir, rule.replace(/^\.\//, "").replace(/\/$/, "")));
  }
}

export function localLinks(manifests: Manifest[], refs: Map<string, {name: string; kind: string}[]>) {
  const byName = new Map<string, {manifest: string; to: string}[]>();
  for (const pkg of manifests) {
    if (!pkg.workspace || !pkg.name) continue;
    for (const {specifier, entry} of pkg.exports) {
      const targets = byName.get(specifier) ?? [];
      targets.push({ manifest: pkg.path, to: entry });
      byName.set(specifier, targets);
    }
  }
  const links = new Map<string, Link>();
  for (const [from, items] of refs) {
    for (const item of items) {
      if (item.kind !== "module") continue;
      for (const link of byName.get(item.name) ?? []) {
        links.set(from + ":" + link.to, { from, ...link });
        if (links.size >= 512) return [...links.values()];
      }
    }
  }
  return [...links.values()];
}

export function workspaceView(manifests: Manifest[], links: Link[], candidates: Entry[],
  context: Map<string, Context>, selected: Set<string>, omitted: number, eligible: number, blockers: string[]) {
  const relevant = new Set([...selected].map(path => posix.parse(path).name.toLowerCase()));
  const contextPaths = [...context].map(([path, kind]) => {
    const stem = posix.parse(path).name.toLowerCase().replace(/\.(test|spec|observer|check)$/, "");
    return { path, kind, related: relevant.has(stem) };
  }).sort((a, b) => Number(b.related) - Number(a.related));
  const ordered = candidates.map(({ path, kind }) => ({ path, kind, selected: selected.has(path) }));
  return {
    manifests: manifests.slice(0, 64),
    links: links.sort((a, b) => Number(selected.has(b.from)) - Number(selected.has(a.from))).slice(0, 128),
    entries: ordered.slice(0, 64),
    context: contextPaths.slice(0, 128),
    omitted: { skipped: omitted, outsideSelection: eligible - selected.size,
      manifests: Math.max(0, manifests.length - 64), links: Math.max(0, links.length - 128),
      entries: Math.max(0, ordered.length - 64), context: Math.max(0, context.size - 128) },
    blockers, limitation: "Static references only. Runtime paths and conditional exports require independent verification.",
  };
}
