import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CheckOutcome,
  createMonitor,
  deleteMonitor,
  getMonitor,
  listChecks,
  listIncidents,
  listLatestChecks,
  listLatestIncidents,
  listMonitors,
  listResponseTimes,
  pauseMonitor,
  runTick,
  testMonitor,
  updateMonitor,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);
const NOBODY = "00000000-0000-4000-8000-000000000000";

const up: CheckOutcome = { status: "up", latencyMs: 42, message: "HTTP 200" };
const down: CheckOutcome = { status: "down", latencyMs: null, message: "HTTP 503" };
const answering = (outcome: CheckOutcome) => async () => outcome;

describe("managing a monitor", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.monitors);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  async function create(input: Parameters<typeof createMonitor>[1], time = "10:00:00") {
    const result = await createMonitor(testDb.db, input, { now: at(time) });
    if (!result.ok) throw new Error(`Invalid monitor: ${result.invalid.join(", ")}`);
    return result.id;
  }

  /** Runs one tick at the given time in which every check gets the same answer. */
  async function tick(time: string, outcome: CheckOutcome) {
    await runTick(testDb.db, {
      source: "worker",
      now: at(time),
      runCheck: answering(outcome),
      wait: async () => {},
    });
  }

  describe("reading one", () => {
    it("finds a monitor by its id", async () => {
      const id = await create({ url: "https://example.com", name: "Shop" });

      expect(await getMonitor(testDb.db, id)).toMatchObject({ id, name: "Shop" });
    });

    it("finds nothing for an id that does not exist, or is not an id at all", async () => {
      expect(await getMonitor(testDb.db, NOBODY)).toBeNull();
      expect(await getMonitor(testDb.db, "not-an-id")).toBeNull();
    });
  });

  describe("editing", () => {
    it("saves the new settings", async () => {
      const id = await create({ url: "https://example.com" });

      const result = await updateMonitor(
        testDb.db,
        id,
        {
          url: "https://example.org/health",
          name: "Health",
          intervalSeconds: 300,
          timeoutSeconds: 5,
          acceptedStatusCodes: "200, 204",
          expectedText: "ok",
          retries: 0,
          slowThresholdMs: 800,
          certExpiryDays: 30,
        },
        { now: at("10:05:00") },
      );

      expect(result).toEqual({ ok: true });
      expect(await getMonitor(testDb.db, id)).toMatchObject({
        url: "https://example.org/health",
        name: "Health",
        intervalSeconds: 300,
        timeoutSeconds: 5,
        acceptedStatusCodes: "200, 204",
        expectedText: "ok",
        retries: 0,
        slowThresholdMs: 800,
        certExpiryDays: 30,
      });
    });

    it("goes back to the defaults for what is left blank", async () => {
      const id = await create({
        url: "https://example.com",
        name: "Shop",
        expectedText: "ok",
        slowThresholdMs: 800,
      });

      await updateMonitor(testDb.db, id, { url: "https://example.org" });

      expect(await getMonitor(testDb.db, id)).toMatchObject({
        name: "example.org",
        expectedText: null,
        slowThresholdMs: null,
        intervalSeconds: 60,
      });
    });

    it("refuses invalid settings, says which, and saves nothing", async () => {
      const id = await create({ url: "https://example.com" });

      const result = await updateMonitor(testDb.db, id, { url: "nonsense", intervalSeconds: 1 });

      expect(result).toEqual({ ok: false, invalid: ["url", "intervalSeconds"] });
      expect((await getMonitor(testDb.db, id))?.address).toBe("https://example.com/");
    });

    it("says so when the monitor does not exist", async () => {
      const result = await updateMonitor(testDb.db, NOBODY, { url: "https://example.com" });

      expect(result).toEqual({ ok: false, notFound: true });
    });

    it("keeps the state, the results and the incidents of the monitor", async () => {
      const id = await create({ url: "https://example.com", retries: 0 });
      await tick("10:00:05", down);

      await updateMonitor(testDb.db, id, { url: "https://example.com", retries: 0 });

      expect((await getMonitor(testDb.db, id))?.status).toBe("down");
      expect(await listChecks(testDb.db, id)).toHaveLength(1);
      expect(await listIncidents(testDb.db, id)).toHaveLength(1);
    });

    it("checks the monitor with its new settings on the next tick", async () => {
      const id = await create({ url: "https://example.com", intervalSeconds: 3600 });
      await tick("10:00:05", up);

      await updateMonitor(
        testDb.db,
        id,
        { url: "https://example.org", intervalSeconds: 3600 },
        { now: at("10:01:00") },
      );
      await tick("10:01:05", up);

      expect(await listChecks(testDb.db, id)).toHaveLength(2);
    });

    it("leaves a paused monitor paused", async () => {
      const id = await create({ url: "https://example.com" });
      await pauseMonitor(testDb.db, id, { now: at("10:00:01") });

      await updateMonitor(testDb.db, id, { url: "https://example.org" }, { now: at("10:01:00") });
      await tick("10:01:05", up);

      expect((await getMonitor(testDb.db, id))?.status).toBe("paused");
      expect(await listChecks(testDb.db, id)).toEqual([]);
    });
  });

  describe("deleting", () => {
    it("removes the monitor with its results and incidents", async () => {
      const id = await create({ url: "https://example.com", retries: 0 });
      await tick("10:00:05", down);

      expect(await deleteMonitor(testDb.db, id)).toBe(true);

      expect(await listMonitors(testDb.db)).toEqual([]);
      expect(await testDb.db.select().from(schema.checkResults)).toEqual([]);
      expect(await testDb.db.select().from(schema.incidents)).toEqual([]);
    });

    it("leaves the other monitors alone", async () => {
      const gone = await create({ url: "https://gone.example" });
      const kept = await create({ url: "https://kept.example" });

      await deleteMonitor(testDb.db, gone);

      expect((await listMonitors(testDb.db)).map((monitor) => monitor.id)).toEqual([kept]);
    });

    it("says so when there was nothing to delete", async () => {
      expect(await deleteMonitor(testDb.db, NOBODY)).toBe(false);
      expect(await deleteMonitor(testDb.db, "not-an-id")).toBe(false);
    });
  });

  describe("testing settings before saving them", () => {
    it("runs one check with the settings given and reports what it found", async () => {
      const requests: unknown[] = [];

      const result = await testMonitor(
        { url: "https://example.com", timeoutSeconds: 5, expectedText: "ok" },
        {
          runCheck: async (request) => {
            requests.push(request);
            return up;
          },
        },
      );

      expect(result).toEqual({
        ok: true,
        check: { status: "up", latencyMs: 42, message: "HTTP 200" },
      });
      expect(requests).toEqual([
        expect.objectContaining({
          url: "https://example.com/",
          timeoutMs: 5000,
          expectedText: "ok",
          acceptedStatusCodes: "200-299",
        }),
      ]);
    });

    it("reports a failure after a single attempt, without retrying", async () => {
      let attempts = 0;

      const result = await testMonitor(
        { url: "https://example.com", retries: 3 },
        {
          runCheck: async () => {
            attempts++;
            return down;
          },
        },
      );

      expect(result).toEqual({
        ok: true,
        check: { status: "down", latencyMs: null, message: "HTTP 503" },
      });
      expect(attempts).toBe(1);
    });

    it("applies the slow threshold, as a real check would", async () => {
      const result = await testMonitor(
        { url: "https://example.com", slowThresholdMs: 20 },
        { runCheck: answering(up) },
      );

      expect(result).toMatchObject({ ok: true, check: { status: "degraded" } });
    });

    it("counts a check that blows up as down", async () => {
      const result = await testMonitor(
        { url: "https://example.com" },
        {
          runCheck: async () => {
            throw new Error("socket hang up");
          },
        },
      );

      expect(result).toMatchObject({
        ok: true,
        check: { status: "down", message: "socket hang up" },
      });
    });

    it("refuses invalid settings without checking anything", async () => {
      let attempts = 0;

      const result = await testMonitor(
        { url: "ftp://example.com", timeoutSeconds: 0 },
        {
          runCheck: async () => {
            attempts++;
            return up;
          },
        },
      );

      expect(result).toEqual({ ok: false, invalid: ["url", "timeoutSeconds"] });
      expect(attempts).toBe(0);
    });

    it("stores nothing", async () => {
      const id = await create({ url: "https://example.com" });

      await testMonitor({ url: "https://example.com" }, { runCheck: answering(down) });

      expect(await listChecks(testDb.db, id)).toEqual([]);
      expect((await getMonitor(testDb.db, id))?.status).toBe("pending");
    });
  });

  describe("history", () => {
    it("lists the latest checks, newest first, up to a limit", async () => {
      const id = await create({ url: "https://example.com", retries: 0 });
      await tick("10:01:00", up);
      await tick("10:02:00", down);
      await tick("10:03:00", up);

      const latest = await listLatestChecks(testDb.db, id, 2);

      expect(latest).toEqual([
        { status: "up", latencyMs: 42, message: "HTTP 200", checkedAt: at("10:03:00") },
        { status: "down", latencyMs: null, message: "HTTP 503", checkedAt: at("10:02:00") },
      ]);
    });

    it("lists the latest incidents, newest first, up to a limit", async () => {
      const id = await create({ url: "https://example.com", retries: 0 });
      for (const [time, outcome] of [
        ["10:01:00", down],
        ["10:02:00", up],
        ["10:03:00", down],
        ["10:04:00", up],
        ["10:05:00", down],
      ] as const) {
        await tick(time, outcome);
      }

      const latest = await listLatestIncidents(testDb.db, id, 2);

      expect(latest).toEqual([
        { startedAt: at("10:05:00"), resolvedAt: null, durationSeconds: null, reason: "HTTP 503" },
        {
          startedAt: at("10:03:00"),
          resolvedAt: at("10:04:00"),
          durationSeconds: 60,
          reason: "HTTP 503",
        },
      ]);
    });
  });

  describe("response times", () => {
    const answer = (latencyMs: number): CheckOutcome => ({ ...up, latencyMs });

    it("gives the last 24 hours in quarters of an hour, oldest first, up to the current one", async () => {
      const id = await create({ url: "https://example.com" }, "09:00:00");

      const points = await listResponseTimes(testDb.db, id, { range: "24h", now: at("10:20:00") });

      expect(points).toHaveLength(96);
      expect(points[0]?.from).toEqual(new Date("2026-12-24T10:30:00Z"));
      expect(points.at(-1)?.from).toEqual(at("10:15:00"));
    });

    it("averages the answers that fall in each quarter of an hour", async () => {
      const id = await create({ url: "https://example.com" }, "09:00:00");
      await tick("10:01:00", answer(100));
      await tick("10:02:00", answer(200));
      await tick("10:16:00", answer(50));

      const points = await listResponseTimes(testDb.db, id, { range: "24h", now: at("10:20:00") });

      expect(points.slice(-2)).toEqual([
        { from: at("10:00:00"), checks: 2, failures: 0, avgMs: 150 },
        { from: at("10:15:00"), checks: 1, failures: 0, avgMs: 50 },
      ]);
    });

    it("has no response time where nothing was checked: that time is no data", async () => {
      const id = await create({ url: "https://example.com" }, "09:00:00");
      await tick("09:50:00", answer(100));
      await pauseMonitor(testDb.db, id, { now: at("09:51:00") });
      await tick("10:01:00", answer(100));

      const points = await listResponseTimes(testDb.db, id, { range: "24h", now: at("10:20:00") });

      expect(points.slice(-3)).toEqual([
        { from: at("09:45:00"), checks: 1, failures: 0, avgMs: 100 },
        { from: at("10:00:00"), checks: 0, failures: 0, avgMs: null },
        { from: at("10:15:00"), checks: 0, failures: 0, avgMs: null },
      ]);
    });

    it("counts failures apart and leaves them out of the average", async () => {
      const id = await create({ url: "https://example.com", retries: 0 }, "09:00:00");
      await tick("10:01:00", answer(100));
      await tick("10:02:00", { status: "down", latencyMs: 9000, message: "HTTP 503" });
      await tick("10:16:00", down);

      const points = await listResponseTimes(testDb.db, id, { range: "24h", now: at("10:20:00") });

      expect(points.slice(-2)).toEqual([
        { from: at("10:00:00"), checks: 2, failures: 1, avgMs: 100 },
        { from: at("10:15:00"), checks: 1, failures: 1, avgMs: null },
      ]);
    });

    it("gives the last 30 days by day: the finished ones from the daily aggregates, today from its results", async () => {
      const id = await create({ url: "https://example.com" }, "09:00:00");
      await testDb.db.insert(schema.dailyAggregates).values([
        {
          monitorId: id,
          day: "2026-12-24",
          checks: 1440,
          failures: 3,
          latencyAvgMs: 120,
          latencyP95Ms: 300,
        },
        {
          monitorId: id,
          day: "2026-11-01",
          checks: 1440,
          failures: 0,
          latencyAvgMs: 999,
          latencyP95Ms: 999,
        },
      ]);
      await tick("10:01:00", answer(80));

      const points = await listResponseTimes(testDb.db, id, { range: "30d", now: at("10:20:00") });

      expect(points).toHaveLength(30);
      expect(points[0]).toEqual({
        from: new Date("2026-11-26T00:00:00Z"),
        checks: 0,
        failures: 0,
        avgMs: null,
      });
      expect(points.slice(-2)).toEqual([
        { from: new Date("2026-12-24T00:00:00Z"), checks: 1440, failures: 3, avgMs: 120 },
        { from: new Date("2026-12-25T00:00:00Z"), checks: 1, failures: 0, avgMs: 80 },
      ]);
    });

    it("only counts the monitor asked for", async () => {
      const id = await create({ url: "https://example.com" }, "09:00:00");
      await create({ url: "https://other.example" }, "09:00:00");
      await tick("10:01:00", answer(100));

      const points = await listResponseTimes(testDb.db, id, { range: "24h", now: at("10:20:00") });

      expect(points.at(-2)).toEqual({ from: at("10:00:00"), checks: 1, failures: 0, avgMs: 100 });
    });
  });
});
