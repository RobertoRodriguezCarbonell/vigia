import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CheckOutcome,
  createMonitor,
  type HttpMonitorInput,
  listChecks,
  listUptime,
  pauseMonitor,
  resumeMonitor,
  runTick,
  setRetentionDays,
} from "./index";

/** A moment in UTC, written as "2026-12-20 10:00". */
const at = (time: string) => new Date(`${time.replace(" ", "T")}:00Z`);

const up = (latencyMs = 42): CheckOutcome => ({ status: "up", latencyMs, message: "HTTP 200" });
const down: CheckOutcome = { status: "down", latencyMs: 900, message: "HTTP 503" };

describe("uptime figures, aggregates and retention", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.monitors);
    await testDb.db.delete(schema.settings);
    await testDb.db.delete(schema.ticks);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  /** One monitor, without retries, whose every check gets the answer the tick is given. */
  async function watch(createdAt: string, input: Partial<HttpMonitorInput> = {}) {
    const created = await createMonitor(
      testDb.db,
      { url: "https://example.com", intervalSeconds: 30, retries: 0, ...input },
      { now: at(createdAt) },
    );
    if (!created.ok) throw new Error(`Invalid monitor: ${created.invalid.join(", ")}`);
    const id = created.id;
    const world = {
      id,
      tick: (time: string, answer: CheckOutcome = up()) =>
        runTick(testDb.db, { source: "worker", now: at(time), runCheck: async () => answer }),
      aggregates: async () => {
        const rows = await testDb.db
          .select()
          .from(schema.dailyAggregates)
          .orderBy(asc(schema.dailyAggregates.day));
        return rows.map(({ monitorId: _, ...figures }) => figures);
      },
      checkTimes: async () => (await listChecks(testDb.db, id)).map((check) => check.checkedAt),
      uptime: async (now: string) => {
        const uptime = (await listUptime(testDb.db, { now: at(now) })).get(id);
        if (!uptime) throw new Error("The monitor has no uptime figures");
        return uptime;
      },
    };
    return world;
  }

  describe("daily aggregates", () => {
    it("adds up the checks of each finished day", async () => {
      const world = await watch("2026-12-20 10:00");
      await world.tick("2026-12-20 10:00", up(100));
      await world.tick("2026-12-20 11:00", up(200));
      await world.tick("2026-12-20 12:00", down);
      await world.tick("2026-12-20 13:00", up(300));

      await world.tick("2026-12-21 00:05");

      expect(await world.aggregates()).toEqual([
        { day: "2026-12-20", checks: 4, failures: 1, latencyAvgMs: 200, latencyP95Ms: 290 },
      ]);
    });

    it("has no latency for a day on which nothing answered", async () => {
      const world = await watch("2026-12-20 10:00");
      await world.tick("2026-12-20 10:00", { status: "down", latencyMs: null, message: "Timeout" });

      await world.tick("2026-12-21 00:05");

      expect(await world.aggregates()).toEqual([
        { day: "2026-12-20", checks: 1, failures: 1, latencyAvgMs: null, latencyP95Ms: null },
      ]);
    });

    it("waits an hour between passes, then counts a result that arrived late", async () => {
      const world = await watch("2026-12-20 10:00");
      await world.tick("2026-12-20 10:00");
      await world.tick("2026-12-21 00:05");
      // A check that started just before midnight and finished after the pass.
      await testDb.db.insert(schema.checkResults).values({
        monitorId: world.id,
        status: "down",
        latencyMs: null,
        message: "Timeout",
        checkedAt: at("2026-12-20 23:59"),
      });

      await world.tick("2026-12-21 00:10");
      const soonAfter = await world.aggregates();
      await world.tick("2026-12-21 01:05");
      const anHourLater = await world.aggregates();

      expect(soonAfter).toMatchObject([{ day: "2026-12-20", checks: 1, failures: 0 }]);
      expect(anHourLater).toMatchObject([{ day: "2026-12-20", checks: 2, failures: 1 }]);
    });

    it("aggregates the day that just ended on the first tick after midnight", async () => {
      const world = await watch("2026-12-20 10:00");
      await world.tick("2026-12-20 23:50");

      await world.tick("2026-12-21 00:01");

      expect(await world.aggregates()).toMatchObject([{ day: "2026-12-20", checks: 1 }]);
    });
  });

  describe("retention", () => {
    it("deletes results older than 30 days unless told otherwise", async () => {
      const world = await watch("2026-11-01 10:00");
      await world.tick("2026-11-01 10:00");
      await world.tick("2026-12-01 09:00");

      await world.tick("2026-12-20 10:00");

      expect(await world.checkTimes()).toEqual([at("2026-12-01 09:00"), at("2026-12-20 10:00")]);
    });

    it("deletes results older than the retention period set in Settings", async () => {
      const world = await watch("2026-11-01 10:00");
      await setRetentionDays(testDb.db, 7);
      await world.tick("2026-12-01 09:00");
      await world.tick("2026-12-14 09:00");

      await world.tick("2026-12-20 10:00");

      expect(await world.checkTimes()).toEqual([at("2026-12-14 09:00"), at("2026-12-20 10:00")]);
    });

    it("keeps the daily aggregates of results it deleted", async () => {
      const world = await watch("2026-11-01 10:00");
      await world.tick("2026-11-01 10:00", down);

      await world.tick("2026-12-20 10:00");
      await world.tick("2026-12-21 10:00");

      expect(await world.aggregates()).toMatchObject([
        { day: "2026-11-01", checks: 1, failures: 1 },
        { day: "2026-12-20", checks: 1, failures: 0 },
      ]);
    });

    it("does not lower a day's figures once some of its results are gone", async () => {
      const world = await watch("2026-12-20 10:00");
      await setRetentionDays(testDb.db, 1);
      await world.tick("2026-12-20 10:00");
      await world.tick("2026-12-20 22:00");
      // Deletes the result of 10:00, a day and two hours old.
      await world.tick("2026-12-21 12:00");

      await world.tick("2026-12-21 13:00");

      expect(await world.checkTimes()).not.toContainEqual(at("2026-12-20 10:00"));
      expect(await world.aggregates()).toMatchObject([{ day: "2026-12-20", checks: 2 }]);
    });

    it("deletes the record of ticks older than a week", async () => {
      const world = await watch("2026-12-01 10:00");
      await world.tick("2026-12-01 10:00");
      await world.tick("2026-12-14 10:00");

      await world.tick("2026-12-20 10:00");

      const ticks = await testDb.db.select().from(schema.ticks).orderBy(asc(schema.ticks.ranAt));
      expect(ticks.map((tick) => tick.ranAt)).toEqual([
        at("2026-12-14 10:00"),
        at("2026-12-20 10:00"),
      ]);
    });
  });

  describe("availability", () => {
    it("has no figure for a monitor without checks", async () => {
      const world = await watch("2026-12-20 10:00");

      const { availability } = await world.uptime("2026-12-20 10:00");

      expect(availability).toEqual({ "24h": null, "7d": null, "30d": null, "90d": null });
    });

    it("is the share of checks that did not find the monitor down", async () => {
      const world = await watch("2026-12-20 09:00");
      await world.tick("2026-12-20 09:00");
      await world.tick("2026-12-20 10:00");
      await world.tick("2026-12-20 11:00", down);
      await world.tick("2026-12-20 12:00");

      const { availability } = await world.uptime("2026-12-20 12:00");

      expect(availability).toEqual({ "24h": 0.75, "7d": 0.75, "30d": 0.75, "90d": 0.75 });
    });

    it("does not go down while the monitor is degraded", async () => {
      const world = await watch("2026-12-20 09:00", { slowThresholdMs: 100 });
      await world.tick("2026-12-20 09:00");
      await world.tick("2026-12-20 10:00", up(5_000));
      await world.tick("2026-12-20 11:00", up(5_000));

      const { availability } = await world.uptime("2026-12-20 12:00");

      expect((await listChecks(testDb.db, world.id)).map((check) => check.status)).toEqual([
        "up",
        "degraded",
        "degraded",
      ]);
      expect(availability["24h"]).toBe(1);
    });

    it("leaves out the time the engine was stopped", async () => {
      const world = await watch("2026-12-18 10:00");
      await world.tick("2026-12-18 10:00");
      await world.tick("2026-12-18 11:00", down);
      // Nothing runs for two days.
      await world.tick("2026-12-20 10:00");
      await world.tick("2026-12-20 11:00");

      const { availability } = await world.uptime("2026-12-20 12:00");

      expect(availability["24h"]).toBe(1);
      expect(availability["7d"]).toBe(0.75);
    });

    it("leaves out the time the monitor was paused", async () => {
      const world = await watch("2026-12-20 08:00");
      await world.tick("2026-12-20 08:00", down);
      await pauseMonitor(testDb.db, world.id, { now: at("2026-12-20 08:30") });
      await world.tick("2026-12-20 09:00", down);
      await world.tick("2026-12-20 10:00", down);
      await resumeMonitor(testDb.db, world.id, { now: at("2026-12-20 10:30") });
      await world.tick("2026-12-20 11:00");

      const { availability } = await world.uptime("2026-12-20 12:00");

      expect(availability["24h"]).toBe(0.5);
    });

    it("covers each period from the daily aggregates, beyond the results that are kept", async () => {
      const world = await watch("2026-10-15 10:00");
      await world.tick("2026-10-15 10:00", down);
      await world.tick("2026-12-01 10:00", down);
      for (let day = 2; day <= 20; day++) {
        await world.tick(`2026-12-${String(day).padStart(2, "0")} 10:00`);
      }

      const { availability } = await world.uptime("2026-12-20 12:00");

      expect(await world.checkTimes()).not.toContainEqual(at("2026-10-15 10:00"));
      expect(availability["24h"]).toBe(1);
      expect(availability["7d"]).toBe(1);
      expect(availability["30d"]).toBe(19 / 20);
      expect(availability["90d"]).toBe(19 / 21);
    });

    it("leaves out what happened before each period", async () => {
      const world = await watch("2026-09-01 10:00");
      await world.tick("2026-09-01 10:00", down);
      await world.tick("2026-12-19 10:00");
      await world.tick("2026-12-20 10:00");

      const { availability } = await world.uptime("2026-12-20 12:00");

      expect(availability["90d"]).toBe(1);
    });
  });

  describe("time without an outage", () => {
    it("counts from when the monitor was added if it never went down", async () => {
      const world = await watch("2026-12-18 10:00");
      await world.tick("2026-12-18 10:00");

      const { noOutageSince } = await world.uptime("2026-12-20 12:00");

      expect(noOutageSince).toEqual(at("2026-12-18 10:00"));
    });

    it("counts from the end of the last outage", async () => {
      const world = await watch("2026-12-18 10:00");
      await world.tick("2026-12-18 10:00", down);
      await world.tick("2026-12-18 11:00");
      await world.tick("2026-12-19 10:00", down);
      await world.tick("2026-12-19 10:30");

      const { noOutageSince } = await world.uptime("2026-12-20 12:00");

      expect(noOutageSince).toEqual(at("2026-12-19 10:30"));
    });

    it("has none while the monitor is down", async () => {
      const world = await watch("2026-12-18 10:00");
      await world.tick("2026-12-18 10:00");
      await world.tick("2026-12-20 10:00", down);

      const { noOutageSince } = await world.uptime("2026-12-20 12:00");

      expect(noOutageSince).toBeNull();
    });

    it("has none before the first check, nor while the monitor is paused", async () => {
      const world = await watch("2026-12-18 10:00");
      const beforeFirstCheck = await world.uptime("2026-12-18 10:00");
      await world.tick("2026-12-18 10:00");
      await pauseMonitor(testDb.db, world.id, { now: at("2026-12-18 11:00") });

      const paused = await world.uptime("2026-12-20 12:00");

      expect(beforeFirstCheck.noOutageSince).toBeNull();
      expect(paused.noOutageSince).toBeNull();
    });
  });
});
