import { defineConfig } from "@playwright/test";

export const E2E_PORT = 3210;

/**
 * Tests that drive the real app in a real browser. `e2e/serve.ts` makes a
 * database of its own with sample data and starts the app on it, so they need
 * only the Postgres the other tests use.
 *
 * The browser is Playwright's own Chromium (`pnpm exec playwright install
 * chromium`). To use one already installed instead, name it:
 * `E2E_BROWSER_CHANNEL=chrome pnpm test:e2e`.
 */
export default defineConfig({
  testDir: "./e2e",
  projects: [
    // The wizard starts from an installation nobody has set up, so it goes
    // first: it creates the account and picks the language the rest count on.
    { name: "setup", testMatch: "setup-wizard.e2e.ts" },
    {
      name: "app",
      testMatch: "**/*.e2e.ts",
      testIgnore: "setup-wizard.e2e.ts",
      dependencies: ["setup"],
    },
  ],
  // One app and one database for all of them: they take turns.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    // A visitor whose browser asks for another language than the installation's.
    locale: "en-US",
    timezoneId: "UTC",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "tsx e2e/serve.ts",
    // Ready once the page the tests are about answers.
    url: `http://localhost:${E2E_PORT}/status`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
  },
});
