import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests reach the same Postgres as local development: share the root .env.
const rootEnvFile = path.join(import.meta.dirname, "../../.env");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

export default defineConfig({});
