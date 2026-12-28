import { describe, expect, it } from "vitest";
import { buildMayMigrate, migrationDatabaseUrl } from "./migration-url";

describe("migrationDatabaseUrl", () => {
  it("prefers the direct address over the pooled one", () => {
    expect(
      migrationDatabaseUrl({
        DATABASE_URL: "postgres://pooled",
        DATABASE_URL_UNPOOLED: "postgres://direct",
      }),
    ).toBe("postgres://direct");
  });

  it("falls back to the only address there is", () => {
    expect(migrationDatabaseUrl({ DATABASE_URL: "postgres://only" })).toBe("postgres://only");
  });

  it("ignores an address left blank", () => {
    expect(
      migrationDatabaseUrl({ DATABASE_URL: "postgres://only", DATABASE_URL_UNPOOLED: "  " }),
    ).toBe("postgres://only");
  });

  it("has nothing to give when no database is configured", () => {
    expect(migrationDatabaseUrl({})).toBeNull();
    expect(migrationDatabaseUrl({ DATABASE_URL: "" })).toBeNull();
  });
});

describe("buildMayMigrate", () => {
  it("migrates for a production deployment", () => {
    expect(buildMayMigrate({ VERCEL_ENV: "production" })).toBe(true);
  });

  it("migrates when run outside Vercel", () => {
    expect(buildMayMigrate({})).toBe(true);
  });

  it("leaves the database alone for a preview", () => {
    expect(buildMayMigrate({ VERCEL_ENV: "preview" })).toBe(false);
  });

  it("migrates for a preview only when asked to", () => {
    expect(buildMayMigrate({ VERCEL_ENV: "preview", VIGIA_MIGRATE_PREVIEWS: "1" })).toBe(true);
    expect(buildMayMigrate({ VERCEL_ENV: "preview", VIGIA_MIGRATE_PREVIEWS: "true" })).toBe(false);
  });

  it("leaves the database alone for any other environment, even when asked to", () => {
    expect(buildMayMigrate({ VERCEL_ENV: "development", VIGIA_MIGRATE_PREVIEWS: "1" })).toBe(false);
    expect(buildMayMigrate({ VERCEL_ENV: "staging" })).toBe(false);
  });
});
