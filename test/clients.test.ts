import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { actionNames, menu } from "../tools/actions.ts";
import { checkBoundaries } from "../tools/boundaries.ts";

test("each explicit plugin action has a distinct English menu entry and a matching shortcut", () => {
  const root = "plugins/hecue/skills";
  assert.deepEqual(readdirSync(root).sort(), ["hecue", ...actionNames].sort());
  const descriptions = new Set<string>();
  const guides = ["README.md", "tools/archive-readme.md", "AGENTS.md"].map(path => readFileSync(path, "utf8"));
  for (const name of actionNames) {
    const label = "hecue:" + name;
    const skill = readFileSync(join(root, name, "SKILL.md"), "utf8");
    const config = readFileSync(join(root, name, "agents/openai.yaml"), "utf8");
    const header = skill.match(/^---\nname: ([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\ndescription: ([^\n]+)\n---\n/);
    assert.equal(header?.[1], name);
    const description = header?.[2];
    assert.ok(description && /^[A-Z][ -~]{19,63}$/.test(description), name);
    descriptions.add(description);
    assert.equal(menu.find(item => item.selector === "$" + label)?.description, description);
    assert.ok(skill.includes("--action " + name), name);
    assert.ok(skill.includes("`$" + label + "`"), name);
    assert.ok(config.includes(`display_name: "${label}"`), name);
    assert.ok(config.includes(`short_description: "${description}"`), name);
    assert.ok(config.includes(`default_prompt: "$${label} `), name);
    for (const size of ["small", "large"]) assert.ok(config.includes(`icon_${size}: "./assets/icon.png"`), name);
    assert.deepEqual(readFileSync(join(root, name, "assets/icon.png")), readFileSync(join(root, "hecue/assets/logo-02.png")), name);
    assert.match(config, /^policy:\n  allow_implicit_invocation: false$/m);
    for (const guide of guides) assert.ok(guide.includes("`$" + label + "`"), name);
  }
  assert.equal(descriptions.size, actionNames.length);
});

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
    assert.ok(readdirSync(join(parent, "skills")).includes("hecue"), parent);
    assert.equal(realpathSync(join(parent, "skills", "hecue")), realpathSync(folder));
  }
  const manifest = JSON.parse(readFileSync(join(plugin.source.path, "plugin.json"), "utf8"));
  assert.equal(manifest.name, plugin.name);
  assert.equal(manifest.version, readFileSync("VERSION", "utf8").trim());
  const ui = manifest.extensions["com.openai"].interface;
  assert.equal(ui.displayName, plugin.name);
  assert.ok(ui.defaultPrompt[0].startsWith("@" + plugin.name + " "));
  assert.equal(catalog.interface.displayName, catalog.name);
  assert.ok(ui.defaultPrompt.every((prompt: string) => prompt.startsWith("@hecue ")));
  for (const call of ["route ROOT", "dispatch ID", "--proposal", "challenge ID", "deliver ID"]) assert.ok(skill.includes(call), call);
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

test("the catalog and skills share the brand mark while the assistant uses its portrait", () => {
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
  assert.equal(ui.shortDescription, "Plan changes, fix issues and verify real-world outcomes");
  assert.equal(field("short_description"), ui.shortDescription);
  const header = readFileSync(join(skill, "SKILL.md"), "utf8").match(/^---\n([\s\S]+?)\n---\n/)?.[1];
  assert.ok(header);
  assert.equal(header.match(/^name: (.+)$/m)?.[1], ui.displayName);
  assert.equal(header.match(/^description: (.+)$/m)?.[1], ui.shortDescription);
  assert.equal(ui.logo, "./skills/hecue/assets/logo-02.png");
  assert.equal(ui.composerIcon, "./skills/hecue/assets/avatar-20.png");
  assert.equal(field("icon_small"), "./assets/logo-02.png");
  assert.equal(field("icon_large"), field("icon_small"));
  assert.equal(realpathSync(join(plugin, ui.logo)), realpathSync(join(skill, field("icon_small"))));
});

test("the six appearance IDs retain the original 512px artwork", () => {
  const images = {
    "logo-01.png": "673e1550c7c1b6b6718db367bdc726ff8bfa4aeb078d3d636b5b4b6623007adf",
    "logo-02.png": "3d71db068188b4227f12e9df9bcda79c33bd94a08a23d26297bf56c368891d32",
    "logo-03.png": "f4d220fa62b095e9af674759231be14b5ee63ad9d9f0b4b3447b4122cfd2a9b0",
    "logo-04.png": "84d4056a6cada0bcf7b40b83f8033b6034978b5958f3512df729cf207ce0581b",
    "logo-05.png": "746d7dcc4bc9b72d2448c05b6e599902803fa79213b44df2b1fa713411f385d5",
    "avatar-20.png": "7a4263894b0f7a13d0923f85cd01437c5ffe4d79389a4eaf795b93561b52ec43",
  };
  for (const [name, sha256] of Object.entries(images)) {
    const image = readFileSync(join("plugins/hecue/skills/hecue/assets", name));
    assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", name);
    assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [512, 512], name);
    assert.equal(createHash("sha256").update(image).digest("hex"), sha256, name);
  }
});
