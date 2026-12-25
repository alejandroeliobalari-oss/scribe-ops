/**
 * End-to-end tests of Roster's key flows in a real browser (PLA3, docs/adr/0016). Run from the
 * repo root with `pnpm e2e` (starts a fresh seeded API and web app; nothing touches your own
 * local data). Each workstream adds its own flows as tests/<flow>.spec.ts.
 */
import { existsSync } from "node:fs";
import { chromium, defineConfig, devices } from "@playwright/test";

// Claude Code cloud sessions come with a Chromium that is a little older than the one this Playwright
// version asks for, and can't download another. Use it there; everywhere else nothing changes.
const CLOUD_CHROMIUM = "/opt/pw-browsers/chromium";
const executablePath = !existsSync(chromium.executablePath()) && existsSync(CLOUD_CHROMIUM) ? CLOUD_CHROMIUM : undefined;

export default defineConfig({
  testDir: "./tests",
  // One seeded database for the run: flows change it, so they run in order.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:5174",
    trace: "off",
    screenshot: "only-on-failure",
    launchOptions: { executablePath },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] }, grep: /@phone/ },
  ],
  webServer: {
    command: "./start.sh",
    url: "http://localhost:5174",
    timeout: 180_000,
    // Always a fresh seeded database: the flows change it.
    reuseExistingServer: false,
  },
});
