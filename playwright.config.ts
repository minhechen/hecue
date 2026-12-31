import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./browser",
  outputDir: "./test-results/browser",
  use: { browserName: "chromium", headless: true },
  workers: 1,
  timeout: 60_000,
  forbidOnly: true,
  reporter: "list",
});
