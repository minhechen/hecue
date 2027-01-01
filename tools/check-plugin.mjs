// Optional native discovery test. Use an isolated profile and a consumer project
// outside the checkout so the repository skill cannot mask a broken plugin.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { createInterface } from "node:readline";
import { menu, selectRequest } from "./actions.ts";
import { route } from "./route.ts";

const source = realpathSync(process.argv[2] ?? ".");
const plugin = join(source, "plugins/hecue");
const descriptor = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8"));
const home = mkdtempSync(join(tmpdir(), "hecue-discovery-"));
const cwd = join(home, "consumer");
const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: join(home, ".codex"), TMPDIR: home,
  XDG_CONFIG_HOME: join(home, "config"), XDG_DATA_HOME: join(home, "data"), XDG_CACHE_HOME: join(home, "cache"),
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", CI: "1", NO_COLOR: "1" };

function install(...args) {
  return JSON.parse(execFileSync("codex", ["plugin", ...args, "--json"], { cwd, env, timeout: 20000 }));
}

async function discover() {
  const server = spawn("codex", ["app-server", "--listen", "stdio://"], { cwd, env, stdio: ["pipe", "pipe", "ignore"] });
  const closed = once(server, "close");
  const timeout = setTimeout(() => server.kill("SIGKILL"), 30000);
  const input = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  const send = message => server.stdin.write(JSON.stringify(message) + "\n");
  async function request(id, method, params) {
    send({ id, method, params });
    for (;;) {
      const line = await input.next();
      assert.ok(!line.done, "Codex ended before answering " + method);
      const response = JSON.parse(line.value);
      if (response.id !== id) continue;
      assert.ifError(response.error);
      return response.result;
    }
  }
  try {
    await request(1, "initialize", { clientInfo: { name: "hecue_check", title: "hecue", version: descriptor.version },
      capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    // plugin/read alone can succeed for a source the user cannot mention.
    const { marketplaces } = await request(2, "plugin/installed", { cwds: [cwd] });
    const matches = marketplaces.flatMap(m => m.plugins).filter(p => p.id === "hecue@hecue-local");
    assert.equal(matches.length, 1, "Expected one installed Hecue plugin");
    const [mention] = matches;
    assert.ok(mention.enabled && mention.installed, "The Hecue plugin must be enabled");
    const { data } = await request(3, "skills/list", { cwds: [cwd], forceReload: true });
    const { plugin } = await request(4, "plugin/read", {
      marketplacePath: join(source, ".agents/plugins/marketplace.json"), pluginName: "hecue",
    });
    assert.deepEqual(data.flatMap(d => d.errors), []);
    assert.equal(mention.interface.displayName, plugin.summary.interface.displayName);
    assert.equal(mention.interface.shortDescription, plugin.summary.interface.shortDescription);
    return { mention, ui: plugin.summary.interface, skills: data.flatMap(d => d.skills).filter(s => s.pluginId === mention.id) };
  } finally {
    server.kill();
    await closed;
    clearTimeout(timeout);
  }
}

try {
  mkdirSync(cwd);
  mkdirSync(env.CODEX_HOME);
  assert.equal(install("marketplace", "add", source).marketplaceName, "hecue-local");
  const installed = install("add", "hecue@hecue-local");
  assert.equal(installed.version, descriptor.version);
  const { mention, ui, skills } = await discover();
  const token = "[@" + mention.name + "](plugin://" + mention.id + ")";
  const request = "Preserve this line.\nAnd this one.  ";
  const automatic = route(cwd, request, "auto");
  assert.equal(automatic.action, "auto");
  assert.deepEqual(route(cwd, token + " " + request), automatic);
  assert.deepEqual(route(cwd, "[@" + mention.name.toUpperCase() + "](plugin://" + mention.id + ") " + request), automatic);
  assert.deepEqual(route(cwd, "@" + mention.name + " " + request), automatic);
  assert.equal(ui.displayName, "hecue");
  assert.equal(ui.shortDescription, descriptor.extensions["com.openai"].interface.shortDescription);
  for (const item of [mention.interface, ui]) {
    assert.equal(item.logo ?? null, null);
    assert.equal(item.composerIcon ?? null, null);
  }
  for (const starter of ui.defaultPrompt) assert.equal(selectRequest(starter).action, "auto");
  const labels = ["hecue:hecue", ...menu.map(item => item.selector.slice(1))];
  assert.deepEqual(skills.map(skill => skill.name).sort(), labels.sort());
  for (const skill of skills) {
    const name = skill.name.split(":")[1];
    const info = skill.interface;
    assert.ok(skill.enabled && realpathSync(skill.path).startsWith(realpathSync(env.CODEX_HOME) + sep));
    assert.deepEqual(readFileSync(skill.path), readFileSync(join(plugin, "skills", name, "SKILL.md")));
    assert.equal(info.displayName, name === "hecue" ? "hecue" : skill.name);
    assert.equal(info.iconSmall ?? null, null);
    assert.equal(info.iconLarge ?? null, null);
    assert.equal(info.shortDescription, skill.description);
    assert.equal(selectRequest(info.defaultPrompt).action, name === "hecue" ? "auto" : name);
    const action = name === "hecue" ? "auto" : name;
    const consumed = route(cwd, request, action);
    assert.equal(consumed.action, action);
    assert.deepEqual(route(cwd, "$" + skill.name + " " + request), consumed);
    assert.deepEqual(route(cwd, "$" + skill.name.toUpperCase() + " " + request), consumed);
    assert.deepEqual(route(cwd, token + " " + request, action), consumed);
  }
  assert.ok(!existsSync(join(cwd, ".agents")) && !existsSync(join(cwd, ".hecue")));
  console.log(JSON.stringify({ plugin: installed.pluginId, version: installed.version, mention: token,
    skills: labels, routes: labels.length + 1, modelCalls: 0 }));
} finally {
  rmSync(home, { recursive: true, force: true });
}
