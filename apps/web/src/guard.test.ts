import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = import.meta.dirname;

/** What anyone may open or call without being signed in. Think twice before adding to it. */
const PUBLIC = new Set([
  "app/setup/page.tsx",
  "app/setup/actions.ts",
  "app/login/page.tsx",
  "app/login/actions.ts",
  "app/reset/page.tsx",
  "app/reset/actions.ts",
  "auth/actions.ts",
  "i18n/actions.ts",
  "theme/actions.ts",
  // Not for browsers: the first asks for VIGIA_TICK_SECRET, the second only exists on Vercel, where it has no public address.
  "app/api/tick/route.ts",
  "app/api/tick/schedule/route.ts",
  // The public status page and its logo: for anyone, once the owner turns the page on.
  "app/status/page.tsx",
  "app/status/logo/route.ts",
  // Called by scheduled jobs, where nobody is signed in: the token in the address is what lets them.
  "app/api/heartbeat/[token]/route.ts",
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Pages, route handlers and server actions: everything a browser can reach. */
function isEntryPoint(relative: string, source: string): boolean {
  if (/(^|\/)(page|route)\.tsx?$/.test(relative)) return true;
  return /["']use server["']/.test(source);
}

/** Every exported function in the file has its own check, not just the first one. */
function isGuarded(source: string): boolean {
  const entryPoints =
    source.match(/^export (default )?async function (?!generateMetadata)/gm) ?? [];
  const checks = source.match(/await requireAdmin\(\)/g) ?? [];
  return entryPoints.length > 0 && checks.length >= entryPoints.length;
}

describe("management screens and actions", () => {
  it("all require a signed-in admin", () => {
    const unguarded = sourceFiles(SRC)
      .map((file) => ({
        relative: path.relative(SRC, file).replaceAll("\\", "/"),
        source: readFileSync(file, "utf8"),
      }))
      .filter(({ relative, source }) => isEntryPoint(relative, source))
      .filter(({ relative }) => !PUBLIC.has(relative))
      .filter(({ source }) => !isGuarded(source))
      .map(({ relative }) => relative);

    expect(unguarded).toEqual([]);
  });
});
