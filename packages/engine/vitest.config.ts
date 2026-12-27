import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests reach the same Postgres as local development: share the root .env.
const rootEnvFile = path.join(import.meta.dirname, "../../.env");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

export default defineConfig({
  test: {
    // Every file makes a database of its own first, and they all do it at once.
    hookTimeout: 30_000,
    // Channel settings are sealed with this; tests never use the real one.
    env: { VIGIA_SECRET: "a-secret-for-tests-of-at-least-32-characters" },
  },
});
