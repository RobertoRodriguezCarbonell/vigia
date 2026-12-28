import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// Local development outside Docker: share the single .env at the repo root.
const rootEnvFile = path.join(import.meta.dirname, "../../.env");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  // A self-contained server for the Docker image. Vercel packages the app itself.
  output: process.env.VERCEL ? undefined : "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../../"),
  transpilePackages: ["@vigia/auth", "@vigia/db", "@vigia/engine", "@vigia/notify"],
};

export default withNextIntl(nextConfig);
