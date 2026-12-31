import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { observeSettings } from "../tools/web/settings.ts";

const original = await readFile("examples/web/settings/index.html", "utf8");
const fixed = original.replace("digest: saved", "digest: selected");
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

test("S1 the displayed success can hide a lost save", async ({ browser }, info) => {
  const checks = await observeSettings(browser, "examples/web/settings", info.outputDir, hash(original));
  expect(checks.map(item => item.outcome)).toEqual(["violated", "met"]);
  expect(checks[0]?.detail).toMatch(/Changes saved.*fresh sign-in weekly.*stored weekly/);
});

test("S1/S2 daily persists after sign-in and an explicit refusal preserves weekly", async ({ browser }, info) => {
  const root = info.outputPath("candidate");
  await mkdir(root);
  await writeFile(join(root, "index.html"), fixed);
  const checks = await observeSettings(browser, root, info.outputDir, hash(fixed));
  expect(checks.map(item => item.outcome)).toEqual(["met", "met"]);
  for (const check of checks) {
    for (const file of check.files) expect((await stat(join(info.outputDir, file))).size).toBeGreaterThan(0);
    const record = JSON.parse(await readFile(info.outputPath("settings-" + check.criterionId + "-record.json"), "utf8"));
    const daily = check.criterionId === "S1";
    const expected = daily ? "daily" : "weekly";
    expect(record).toMatchObject({
      buildId: hash(fixed), refreshed: expected, fresh: expected, stored: expected, control: "weekly",
      blockedRequests: 0, reads: { initial: 1, refresh: 1, signin: 1 },
      attempts: [{ value: "daily", status: daily ? 200 : 503 }],
    });
  }
});

test("S2 reports a false success on refusal", async ({ browser }, info) => {
  const root = info.outputPath("candidate");
  await mkdir(root);
  const broken = fixed.replace("if (!response.ok)", "if (false)");
  await writeFile(join(root, "index.html"), broken);
  const checks = await observeSettings(browser, root, info.outputDir, hash(broken));
  expect(checks.map(item => item.outcome)).toEqual(["met", "violated"]);
  expect(checks[1]?.detail).toContain("Changes saved");
});

test("S3 a missing read withholds S1, but never erases a known failure", async ({ browser }, info) => {
  const root = info.outputPath("candidate");
  await mkdir(root);
  await writeFile(join(root, "index.html"), fixed);
  const partial = await observeSettings(browser, root, info.outputDir, hash(fixed), { withholdFreshRead: true });
  expect(partial.map(item => item.criterionId)).toEqual(["S2"]);
  const failure = await observeSettings(browser, "examples/web/settings", info.outputPath("fault"), hash(original),
    { withholdFreshRead: true });
  expect(failure[0]?.outcome).toBe("violated");
});

test("mismatched settings build stops before collection", async ({ browser }, info) => {
  await expect(observeSettings(browser, "examples/web/settings", info.outputDir, hash(fixed)))
    .rejects.toThrow("build ID mismatch");
});

test("an unapproved settings request cannot be hidden by a valid daily save", async ({ browser }, info) => {
  const root = info.outputPath("candidate");
  await mkdir(root);
  const extra = fixed.replace('const response = await fetch("/digest/avery", { cache:',
    'await fetch("/unrelated").catch(() => {}); const response = await fetch("/digest/avery", { cache:');
  await writeFile(join(root, "index.html"), extra);
  const checks = await observeSettings(browser, root, info.outputDir, hash(extra));
  expect(checks.map(check => check.outcome)).toEqual(["violated", "violated"]);
  expect(checks[0]?.detail).toContain("outside the permitted routes");
});

test("a weekly default cannot substitute for a fresh account read on refusal", async ({ browser }, info) => {
  const root = info.outputPath("candidate");
  await mkdir(root);
  const stale = fixed.replace('const response = await fetch("/digest/avery", { cache: "no-store" });',
    'const response = {json: () => ({digest:"weekly"})};');
  await writeFile(join(root, "index.html"), stale);
  const checks = await observeSettings(browser, root, info.outputDir, hash(stale));
  expect(checks.map(check => check.outcome)).toEqual(["violated", "violated"]);
  expect(checks[1]?.detail).toContain("missing account read");
});
