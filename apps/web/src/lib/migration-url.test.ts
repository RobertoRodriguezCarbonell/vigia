import { describe, expect, it } from "vitest";
import { migrationDatabaseUrl } from "./migration-url";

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
