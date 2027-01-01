import { createHash, randomUUID } from "node:crypto";
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { actionNames } from "./actions.ts";

const ids = ["01", "02", "03", "04", "05", "20"];
const defaults = { assistant: "02", skills: "02" };
type Choices = typeof defaults;
const source = import.meta.url.endsWith(".ts") ? join(import.meta.dirname, "..") : import.meta.dirname;
const plugin = "plugins/hecue";
const skill = plugin + "/skills/hecue";
const assets = skill + "/assets";
const image = (id: string) => (id === "20" ? "avatar-" : "logo-") + id + ".png";
const images = ids.map(image);
const marker = ".hecue-appearance.json";
const usage = "Usage: hecue appearance [01|02|03|04|05|reset|sync|--edit] or appearance [--assistant ID] [--skills ID]";

function settingsDirectory() {
  const base = process.env.XDG_CONFIG_HOME;
  return join(base && isAbsolute(base) ? base : join(homedir(), ".config"), "hecue");
}

function valid(value: unknown): value is Choices {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { assistant, skills } = value as Choices;
  return Object.keys(value).length === 2 && ids.includes(assistant) && ids.includes(skills);
}

// Fingerprint a managed copy before replacing it. Never follow a link or discard local edits.
function fingerprint(root: string, choices: Choices) {
  const hash = createHash("sha256").update(JSON.stringify([choices.assistant, choices.skills]));
  function visit(dir: string) {
    for (const name of readdirSync(join(root, dir)).sort()) {
      const path = join(dir, name);
      if (path === marker) continue;
      const entry = lstatSync(join(root, path));
      // Opening a folder in Finder may add view preferences to an otherwise unchanged copy.
      if (name === ".DS_Store" && entry.isFile()) continue;
      hash.update(JSON.stringify([path, entry.mode, entry.isDirectory()]));
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) hash.update(createHash("sha256").update(readFileSync(join(root, path))).digest());
      else throw new Error("The personal Hecue copy contains an unexpected link or special file.");
    }
  }
  visit("");
  return hash.digest("hex");
}

function preferences() {
  const parent = settingsDirectory();
  const root = join(parent, "appearance");
  const dir = lstatSync(parent, { throwIfNoEntry: false });
  if (dir && !dir.isDirectory()) throw new Error("Expected a Hecue settings directory.");
  const existing = lstatSync(root, { throwIfNoEntry: false });
  if (!existing) return { ...defaults, personal: false, marketplace: source, skill: join(source, skill) };
  const record = join(root, marker);
  if (!existing.isDirectory() || !lstatSync(record, { throwIfNoEntry: false })?.isFile()) {
    throw new Error("Unrecognized appearance directory. Move it aside before saving a personal copy.");
  }
  const state = JSON.parse(readFileSync(record, "utf8"));
  if ((state?.format !== 1 && state?.format !== 2) || !valid(state.choices) || state.digest !== fingerprint(root, state.choices)) {
    throw new Error("The personal Hecue copy changed. Back up your edits and move the copy aside before saving.");
  }
  // Format 1 saved the portrait even when only the skills were customized.
  // Reads stay passive. The next save or sync applies the new default.
  const choices: Choices = state.choices;
  const inherited = state.format === 1 && choices.assistant === "20";
  return { ...choices, ...(inherited ? { assistant: defaults.assistant, needsSync: true } : {}),
    personal: true, marketplace: root, skill: join(root, skill) };
}

// Generate only the client files. The public catalog never inherits a local preference.
function generate(root: string, choices: Choices) {
  const read = (path: string) => readFileSync(join(source, path));
  const write = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(root, path)), { recursive: true, mode: 0o700 });
    writeFileSync(join(root, path), content, { flag: "wx", mode: 0o600 });
  };
  for (const file of [".agents/plugins/marketplace.json", ...images.map(name => assets + "/" + name),
    assets + "/logo-02.svg", assets + "/appearance.html"]) write(file, read(file));
  const descriptor = JSON.parse(read(plugin + "/plugin.json").toString());
  descriptor.extensions["com.openai"].interface.composerIcon = "./skills/hecue/assets/" + image(choices.assistant);
  write(plugin + "/plugin.json", JSON.stringify(descriptor, null, 2) + "\n");
  for (const name of ["hecue", ...actionNames]) {
    const dir = plugin + "/skills/" + name;
    const config = dir + "/agents/openai.yaml";
    const local = name === "hecue" ? image(choices.skills) : "icon.png";
    if (name !== "hecue") write(dir + "/assets/icon.png", read(assets + "/" + image(choices.skills)));
    write(dir + "/SKILL.md", read(dir + "/SKILL.md"));
    write(config, read(config).toString().replace(/^(  icon_(?:small|large): )".+"$/gm, '$1"./assets/' + local + '"'));
  }
  write(marker, JSON.stringify({ format: 2, choices, digest: fingerprint(root, choices) }) + "\n");
}

// Keep one stable registration path across saves and upgrades. Build the whole
// tree first so an interrupted copy cannot leave a mixture of old and new skills.
function save(update: Partial<Choices>) {
  const parent = settingsDirectory();
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (!lstatSync(parent).isDirectory()) throw new Error("Expected a Hecue settings directory.");
  const root = join(parent, "appearance");
  const lock = join(parent, ".appearance-lock");
  mkdirSync(lock, { mode: 0o700 });
  try {
    const before = preferences();
    const choices = { assistant: before.assistant, skills: before.skills, ...update };
    if (!valid(choices)) throw new Error(usage);
    const stage = mkdtempSync(join(parent, ".appearance-"));
    const previous = join(lock, "previous");
    try {
      generate(stage, choices);
      if (before.personal) renameSync(root, previous);
      try {
        renameSync(stage, root);
      } catch (error) {
        if (before.personal) renameSync(previous, root);
        throw error;
      }
      if (before.personal) rmSync(previous, { recursive: true });
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
    return preferences();
  } finally {
    rmdirSync(lock);
  }
}

async function edit() {
  const prefix = "/" + randomUUID() + "/";
  let host = "";
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; img-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
    const json = (status: number, value: unknown) =>
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    if (req.headers.host !== host || !req.url?.startsWith(prefix)) return res.writeHead(404).end();
    const name = req.url.slice(prefix.length);
    try {
      if (req.method === "GET") {
        if (name === "preferences") return json(200, preferences());
        if (name === "" || images.includes(name)) {
          const body = readFileSync(join(source, assets, name || "appearance.html"));
          return res.writeHead(200, { "Content-Type": name ? "image/png" : "text/html; charset=utf-8" }).end(body);
        }
      }
      if (req.method === "POST" && name === "preferences" && req.headers.origin === "http://" + host &&
          req.headers["content-type"]?.split(";")[0] === "application/json") {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 256) return json(413, { error: "Request too large." });
        }
        let value: unknown;
        try { value = JSON.parse(body); } catch { value = null; }
        if (!valid(value)) return json(400, { error: "Invalid icon selection." });
        return json(200, save(value));
      }
      res.writeHead(404).end();
    } catch {
      json(500, { error: "Could not access the personal copy. Check it with hecue appearance." });
    }
  });
  await new Promise<void>((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not start the appearance editor.");
  host = "127.0.0.1:" + address.port;
  setTimeout(() => { server.close(); server.closeAllConnections(); }, 5 * 60_000).unref();
  return "http://" + host + prefix;
}

export function appearance(args: string[]) {
  if (!args.length) return preferences();
  if (args.length === 1) {
    const value = args[0]!;
    if (value === "--edit") return edit();
    if (value === "reset") return save(defaults);
    if (value === "sync") return save({});
    if (value === "20") throw new Error("Choose where to use the portrait with --assistant 20 or --skills 20.");
    if (ids.includes(value)) return save({ assistant: value, skills: value });
  }
  const update: Partial<Choices> = {};
  for (let i = 0; i < args.length; i += 2) {
    const option = args[i], value = args[i + 1];
    if ((option !== "--assistant" && option !== "--skills") || !value || !ids.includes(value)) throw new Error(usage);
    const key = option === "--assistant" ? "assistant" : "skills";
    if (update[key]) throw new Error(usage);
    update[key] = value;
  }
  return save(update);
}
