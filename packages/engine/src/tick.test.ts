import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { effectiveInterval, getEngineStatus, runTick, type TickSource } from "./index";

const START = new Date("2026-12-25T10:00:00Z").getTime();

describe("engine status", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.ticks);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  /** Runs one tick at each of the given moments, in seconds after the start. */
  async function ticksAt(seconds: number[], source: TickSource = "worker") {
    for (const second of seconds) {
      await runTick(testDb.db, { source, now: new Date(START + second * 1000) });
    }
  }

  it("reports that the engine has never run on a fresh installation", async () => {
    const status = await getEngineStatus(testDb.db);

    expect(status).toEqual({ lastTickAt: null, cadenceSeconds: null });
  });

  it("reports when the engine last ran", async () => {
    await ticksAt([0, 30]);

    const status = await getEngineStatus(testDb.db);

    expect(status.lastTickAt).toEqual(new Date("2026-12-25T10:00:30Z"));
  });

  it("cannot tell the cadence from a single tick", async () => {
    await ticksAt([0]);

    expect((await getEngineStatus(testDb.db)).cadenceSeconds).toBeNull();
  });

  it("measures the cadence as the time between ticks", async () => {
    await ticksAt([0, 900, 1800, 2700]);

    expect((await getEngineStatus(testDb.db)).cadenceSeconds).toBe(900);
  });

  it("counts every tick, whatever triggered it", async () => {
    // A schedule every 15 minutes, and an outside trigger filling the gaps every 5.
    await ticksAt([0, 900, 1800], "schedule");
    await ticksAt([300, 600, 1200, 1500], "external");

    expect((await getEngineStatus(testDb.db)).cadenceSeconds).toBe(300);
  });

  it("is not thrown off by one tick that came late", async () => {
    await ticksAt([0, 60, 120, 180, 900, 960, 1020]);

    expect((await getEngineStatus(testDb.db)).cadenceSeconds).toBe(60);
  });

  it("follows the latest ticks when the trigger changes", async () => {
    // A worker for a while, then only a schedule every 15 minutes.
    const worker = Array.from({ length: 30 }, (_, index) => index * 5);
    const schedule = Array.from({ length: 11 }, (_, index) => 1000 + index * 900);
    // Written straight to the record: only when the ticks ran matters here.
    await testDb.db.insert(schema.ticks).values([
      ...worker.map((second) => ({ source: "worker", ranAt: new Date(START + second * 1000) })),
      ...schedule.map((second) => ({
        source: "schedule",
        ranAt: new Date(START + second * 1000),
      })),
    ]);

    expect((await getEngineStatus(testDb.db)).cadenceSeconds).toBe(900);
  });
});

describe("effective interval", () => {
  it("is the configured one when the engine runs more often than that", () => {
    expect(effectiveInterval(60, 5)).toEqual({ seconds: 60, slower: false });
  });

  it("is the cadence of the engine when that is slower than configured", () => {
    expect(effectiveInterval(60, 900)).toEqual({ seconds: 900, slower: true });
  });

  it("is the configured one while the cadence is unknown", () => {
    expect(effectiveInterval(60, null)).toEqual({ seconds: 60, slower: false });
  });

  it("forgives a trigger that is a few seconds late", () => {
    expect(effectiveInterval(60, 64)).toEqual({ seconds: 60, slower: false });
  });

  it("does not forgive a cadence clearly slower than configured", () => {
    expect(effectiveInterval(60, 90)).toEqual({ seconds: 90, slower: true });
  });
});
