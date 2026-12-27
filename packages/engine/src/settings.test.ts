import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getSettings, setDefaultLocale, setRetentionDays } from "./index";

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
    expect((await getSettings(testDb.db)).defaultLocale).toBeNull();
  });

  it("remembers the default language the admin picked", async () => {
    await setDefaultLocale(testDb.db, "es");

    expect((await getSettings(testDb.db)).defaultLocale).toBe("es");
  });

  it("replaces the default language when the admin picks another", async () => {
    await setDefaultLocale(testDb.db, "es");
    await setDefaultLocale(testDb.db, "en");

    expect((await getSettings(testDb.db)).defaultLocale).toBe("en");
    expect(await testDb.db.select().from(schema.settings)).toHaveLength(1);
  });

  it("keeps check results for 30 days until the admin says otherwise", async () => {
    expect((await getSettings(testDb.db)).retentionDays).toBe(30);
  });

  it("remembers the retention period the admin set, without touching the language", async () => {
    await setDefaultLocale(testDb.db, "es");

    const saved = await setRetentionDays(testDb.db, 90);

    expect(saved).toBe(true);
    expect(await getSettings(testDb.db)).toEqual({ defaultLocale: "es", retentionDays: 90 });
  });

  it.each([0, -3, 1.5, 366, Number.NaN])("refuses a retention period of %s days", async (days) => {
    const saved = await setRetentionDays(testDb.db, days);

    expect(saved).toBe(false);
    expect((await getSettings(testDb.db)).retentionDays).toBe(30);
  });
});
