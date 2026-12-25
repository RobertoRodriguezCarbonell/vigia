import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getEngineStatus, runTick } from "./index";

describe("engine tick", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  it("reports that the engine has never run on a fresh installation", async () => {
    const status = await getEngineStatus(testDb.db);

    expect(status.lastTickAt).toBeNull();
  });

  it("reports when the engine last ran", async () => {
    await runTick(testDb.db, { source: "worker", now: new Date("2026-12-25T10:00:00Z") });
    await runTick(testDb.db, { source: "worker", now: new Date("2026-12-25T10:00:30Z") });

    const status = await getEngineStatus(testDb.db);

    expect(status.lastTickAt).toEqual(new Date("2026-12-25T10:00:30Z"));
  });
});
