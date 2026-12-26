import { defineConfig } from "tsup";

// One self-contained file, so the Docker image needs no node_modules for the worker.
export default defineConfig({
  entry: ["src/index.ts", "src/reset-password.ts"],
  format: ["cjs"],
  platform: "node",
  target: "node22",
  noExternal: [/.*/],
  external: ["pg-native"],
  shims: true,
  clean: true,
});
