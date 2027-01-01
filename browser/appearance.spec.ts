import { expect, test, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

async function editor(page: Page, home: string, exercise: (endpoint: string) => Promise<void>) {
  const server = spawn(process.execPath, ["tools/cli.ts", "appearance", "--edit"], {
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = once(server, "close");
  try {
    const output = createInterface({ input: server.stdout });
    const [url] = await Promise.race([once(output, "line", { signal: AbortSignal.timeout(10_000) }), closed]);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
    await page.goto(url);
    await expect(page.getByRole("group", { name: "Assistant" }).getByRole("radio").first()).toBeEnabled();
    await exercise(url + "preferences");
  } finally {
    server.kill();
    await closed;
  }
}

const choice = (page: Page, name: string, id: string) => page.locator(`input[name="${name}"][value="${id}"]`);

async function preview(page: Page, assistant: string, skills: string) {
  for (const [name, id] of Object.entries({ assistant, skills })) {
    await expect(choice(page, name, id)).toBeChecked();
    const image = page.locator("#" + name);
    await expect(image).toHaveAttribute("src", id === "20" ? "avatar-20.png" : "logo-" + id + ".png");
    await expect(image).toHaveJSProperty("naturalWidth", 512);
  }
  await expect(page.locator("header img")).toHaveAttribute("src", "logo-02.png");
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "logo-02.png");
}

test("local icons preview separately and persist only on save across editor restarts", async ({ page }) => {
  const home = mkdtempSync(join(tmpdir(), "hecue user's icons-"));
  const save = page.getByRole("button", { name: "Save changes" });
  const reset = page.getByRole("button", { name: "Restore defaults" });
  const status = page.getByRole("status");
  try {
    await page.setViewportSize({ width: 1100, height: 800 });
    await editor(page, home, async endpoint => {
      const settings = async () => (await page.request.get(endpoint)).json();
      await preview(page, "02", "02");
      const headers = { origin: new URL(endpoint).origin };
      const valid = { assistant: "04", skills: "03" };
      expect((await page.request.post(endpoint, { data: valid })).status()).toBe(404);
      for (const data of [{ assistant: "01" }, { ...valid, skills: "06" }, { ...valid, extra: true }]) {
        expect((await page.request.post(endpoint, { headers, data })).status()).toBe(400);
      }
      expect(await settings()).toMatchObject({ assistant: "02", skills: "02", personal: false });
      await expect(reset).toBeDisabled();
      for (const name of ["Assistant", "Skills"]) {
        const options = page.getByRole("group", { name }).getByRole("radio");
        await expect(options).toHaveCount(6);
        await expect(options.first()).toHaveAccessibleName("Navy mint 02");
        await expect(options.last()).toHaveAccessibleName("Portrait 20");
      }
      for (const id of ["02", "01", "03", "04", "05", "20"]) {
        await choice(page, "assistant", id).check();
        await preview(page, id, "02");
      }
      await choice(page, "assistant", "20").press("ArrowRight");
      await preview(page, "02", "02");
      for (const id of ["03", "04", "05", "01", "02", "20"]) {
        await choice(page, "skills", id).check();
        await preview(page, "02", id);
      }
      await expect(status).toHaveText("Unsaved changes");
      expect(await settings()).toMatchObject({ assistant: "02", skills: "02", personal: false });
      await save.click();
      await expect(status).toContainText("Saved locally");
      await expect(save).toBeDisabled();
      expect(await settings()).toMatchObject({ assistant: "02", skills: "20", personal: true });
      await expect(page.locator("#commands")).toContainText("codex plugin add hecue@hecue-local");
      await expect(page.locator("#commands")).toContainText("user'\\''s icons");
      await expect(page.locator("#path")).toHaveText((await settings()).skill);
      await reset.click();
      await preview(page, "02", "02");
      await expect(status).toHaveText("Unsaved changes");
      await page.reload();
      await preview(page, "02", "20");
      await reset.click();
      await choice(page, "assistant", "20").check();
      await preview(page, "20", "02");
      expect(await settings()).toMatchObject({ assistant: "02", skills: "20" });
      await save.click();
      await expect(status).toContainText("Saved locally");
      await page.reload();
      await preview(page, "20", "02");
    });
    await page.setViewportSize({ width: 320, height: 720 });
    await page.emulateMedia({ colorScheme: "dark" });
    await editor(page, home, async () => {
      await preview(page, "20", "02");
      await reset.click();
      await save.click();
      await expect(status).toContainText("Saved locally");
      await expect(page.locator("#commands")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.reload();
      await preview(page, "02", "02");
      await expect(reset).toBeDisabled();
      await expect(save).toBeDisabled();
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the old assistant default requires a save to apply 02 or an explicit portrait choice", async ({ page }) => {
  const home = mkdtempSync(join(tmpdir(), "hecue-upgrade-icons-"));
  const status = page.getByRole("status");
  const save = page.getByRole("button", { name: "Save changes" });
  try {
    await editor(page, home, async endpoint => {
      const current = await (await page.request.get(endpoint)).json();
      const legacy = { ...current, personal: true, needsSync: true, assistant: "02", skills: "03" };
      for (const assistant of ["02", "20"]) {
        await page.route(endpoint, route => route.fulfill({ json: legacy }), { times: 1 });
        await page.reload();
        await preview(page, "02", "03");
        await expect(status).toContainText("Save to use logo 02 for @hecue");
        await expect(status).toContainText("choose Portrait under Assistant");
        await expect(save).toBeEnabled();
        if (assistant === "20") await choice(page, "assistant", assistant).check();
        await save.click();
        await expect(status).toContainText("Saved locally");
        await expect(page.locator("#commands")).toBeVisible();
        await page.reload();
        await preview(page, assistant, "03");
        await expect(save).toBeDisabled();
      }
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("save errors keep the draft separate from stored values and failed loads disable edits", async ({ page }) => {
  const home = mkdtempSync(join(tmpdir(), "hecue-save-icons-"));
  const status = page.getByRole("status");
  try {
    await editor(page, home, async endpoint => {
      await page.getByRole("button", { name: "Save defaults" }).click();
      await expect(status).toContainText("Saved locally");
      const original = await (await page.request.get(endpoint)).json();
      expect(original).toMatchObject({ assistant: "02", skills: "02", personal: true });
      await choice(page, "skills", "05").check();
      const save = page.getByRole("button", { name: "Save changes" });
      for (const mock of [{ status: 500 }, { status: 200, json: original }]) {
        await page.route(endpoint, route => route.fulfill(mock), { times: 1 });
        await save.click();
        await expect(status).toContainText("Could not confirm");
        await expect(save).toBeEnabled();
        await preview(page, "02", "05");
      }
      await page.reload();
      await preview(page, "02", "02");
      await page.route(endpoint, route => route.abort());
      await page.reload();
      await expect(status).toContainText("Could not load");
      await expect(page.locator("#assistant")).toHaveAttribute("src", "logo-02.png");
      await expect(save).toBeDisabled();
      await expect(choice(page, "skills", "05")).toBeDisabled();
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
