/**
 * End-to-end tests of Roster's key flows in a real browser (PLA3, docs/adr/0016). Run from the
 * repo root with `pnpm e2e` (starts a fresh seeded API and web app; nothing touches your own
 * local data). Each workstream adds its own flows as tests/<flow>.spec.ts.
 */
import { defineConfig, devices } from "@playwright/test";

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
