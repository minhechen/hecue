import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { checkBoundaries } from "../tools/boundaries.ts";

test("project selectors and the desktop catalog resolve to the same Hecue workflow", () => {
  const catalog = JSON.parse(readFileSync(".agents/plugins/marketplace.json", "utf8"));
  assert.equal(catalog.name, "hecue-local");
  assert.equal(catalog.plugins.length, 1);
  const plugin = catalog.plugins[0];
  assert.equal(plugin.name, "hecue");
  assert.deepEqual(plugin.source, { source: "local", path: "./plugins/hecue" });
  assert.equal(plugin.policy.installation, "AVAILABLE");
  const folder = resolve(plugin.source.path, "skills", plugin.name);
  const skill = readFileSync(join(folder, "SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: hecue\n/);
  for (const parent of [".agents", ".claude", ".github"]) {
    assert.equal(realpathSync(join(parent, "skills", "hecue")), realpathSync(folder));
  }
  const manifest = JSON.parse(readFileSync(join(plugin.source.path, "plugin.json"), "utf8"));
  assert.equal(manifest.name, plugin.name);
  assert.equal(manifest.version, readFileSync("VERSION", "utf8").trim());
  const ui = manifest.extensions["com.openai"].interface;
  assert.equal(ui.displayName, plugin.name);
  assert.ok(ui.defaultPrompt[0].startsWith("@" + plugin.name + " "));
  assert.equal(catalog.interface.displayName, catalog.name);
  const config = readFileSync(join(folder, "agents/openai.yaml"), "utf8");
  assert.ok(config.includes('display_name: "' + ui.displayName + '"'));
  assert.ok(config.includes('default_prompt: "$' + plugin.name + ' '));
});

test("the naming check covers the marketplace, plugin, skill and client prompts", () => {
  const errors = checkBoundaries(".", ["hecue"]);
  for (const file of [".agents/plugins/marketplace.json", "plugins/hecue/plugin.json",
    "plugins/hecue/skills/hecue/SKILL.md", "plugins/hecue/skills/hecue/agents/openai.yaml"]) {
    assert.ok(errors.some(error => error.includes(file + ":")), file);
  }
});

test("the plugin and portable skill share a lowercase label and English summary and use client defaults for icons", () => {
  const plugin = "plugins/hecue";
  const skill = join(plugin, "skills/hecue");
  const ui = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8")).extensions["com.openai"].interface;
  const config = readFileSync(join(skill, "agents/openai.yaml"), "utf8");
  const field = (key: string) => {
    const match = config.match(new RegExp('^  ' + key + ': "([^"]+)"$', "m"));
    assert.ok(match?.[1], key);
    return match[1];
  };
  assert.equal(ui.displayName, "hecue");
  assert.equal(field("display_name"), ui.displayName);
  assert.equal(ui.shortDescription, "Plan, fix, verify results");
  assert.equal(field("short_description"), ui.shortDescription);
  const header = readFileSync(join(skill, "SKILL.md"), "utf8").match(/^---\n([\s\S]+?)\n---\n/)?.[1];
  assert.ok(header);
  assert.equal(header.match(/^name: (.+)$/m)?.[1], ui.displayName);
  assert.equal(header.match(/^description: (.+)$/m)?.[1], ui.shortDescription);
  assert.ok(!("logo" in ui) && !("composerIcon" in ui));
  assert.doesNotMatch(config, /^\s*icon_(small|large):/m);
});
