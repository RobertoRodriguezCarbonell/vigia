import { defineConfig } from "@playwright/test";
import { E2E_PORT } from "./playwright.config";

/**
 * Takes the pictures the README shows, from an installation made for them
 * (`e2e/showcase.ts`): `pnpm --filter @vigia/web screenshots`. Not part of
 * the tests: run it when a screen in the README has changed.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "readme-screenshots.ts",
  workers: 1,
  timeout: 120_000,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    locale: "en-US",
    timezoneId: "UTC",
    viewport: { width: 1000, height: 900 },
    // Sharp on the screens most people read the README on.
    deviceScaleFactor: 2,
  },
  webServer: {
    command: "tsx e2e/serve.ts --showcase",
    url: `http://localhost:${E2E_PORT}/status`,
    timeout: 300_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
  },
});
