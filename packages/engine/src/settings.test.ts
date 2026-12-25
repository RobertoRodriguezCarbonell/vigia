import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getSettings, setDefaultLocale } from "./index";

describe("installation settings", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.settings);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  it("has no default language until the admin picks one", async () => {
    expect(await getSettings(testDb.db)).toEqual({ defaultLocale: null });
  });

  it("remembers the default language the admin picked", async () => {
    await setDefaultLocale(testDb.db, "es");

    expect(await getSettings(testDb.db)).toEqual({ defaultLocale: "es" });
  });

  it("replaces the default language when the admin picks another", async () => {
    await setDefaultLocale(testDb.db, "es");
    await setDefaultLocale(testDb.db, "en");

    expect(await getSettings(testDb.db)).toEqual({ defaultLocale: "en" });
    expect(await testDb.db.select().from(schema.settings)).toHaveLength(1);
  });
});
