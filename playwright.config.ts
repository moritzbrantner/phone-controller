import { defineConfig, devices } from "@playwright/test";

// Chromium runs everything. Firefox and WebKit prove what their automation can reach: they cannot
// simulate several fingers, tilt or network loss.
const portable = /@portable/;
const hosted = Boolean(process.env["CI"]);

export default defineConfig({
  testDir: "./browser",
  forbidOnly: hosted,
  retries: 0,
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: hosted
    ? [["list"], ["html", { open: "never", outputFolder: "reports/browser" }]]
    : "list",
  use: {
    actionTimeout: 10_000,
    trace: "retain-on-failure",
    viewport: { width: 1280, height: 720 },
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" }, grep: portable },
    { name: "webkit", use: { ...devices["Desktop Safari"] }, grep: portable },
  ],
});
