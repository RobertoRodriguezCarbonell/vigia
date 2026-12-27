import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CheckOutcome,
  createMonitor,
  type HttpMonitorInput,
  listChecks,
  listIncidents,
  listMonitors,
  pauseMonitor,
  resumeMonitor,
  runTick,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

const up: CheckOutcome = { status: "up", latencyMs: 42, message: "HTTP 200" };
const down: CheckOutcome = { status: "down", latencyMs: 180, message: "HTTP 503" };

describe("monitor states across ticks", () => {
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

  /**
   * One monitor checked every 30 s against a scripted network: each check takes
   * the next answer, and the last one repeats. Waits between retries are
   * recorded instead of slept.
   */
  async function watch(input: Partial<HttpMonitorInput>, answers: CheckOutcome[]) {
    const created = await createMonitor(
      testDb.db,
      { url: "https://example.com", intervalSeconds: 30, ...input },
      { now: at("10:00:00") },
    );
    if (!created.ok) throw new Error(`Invalid monitor: ${created.invalid.join(", ")}`);
    const id = created.id;
    const script = [...answers];
    const world = {
      id,
      attempts: 0,
      waits: [] as number[],
      tick: (time: string) =>
        runTick(testDb.db, {
          source: "worker",
          now: at(time),
          runCheck: async () => {
            world.attempts += 1;
            return (script.length > 1 ? script.shift() : script[0]) as CheckOutcome;
          },
          wait: async (ms) => {
            world.waits.push(ms);
          },
        }),
      monitor: async () => {
        const [monitor] = await listMonitors(testDb.db);
        return monitor as NonNullable<typeof monitor>;
      },
      status: async () => (await world.monitor()).status,
      checks: () => listChecks(testDb.db, id),
      incidents: () => listIncidents(testDb.db, id),
    };
    return world;
  }

  describe("retries", () => {
    it("retries a failed check within the same tick before calling the monitor down", async () => {
      const world = await watch({ retries: 2 }, [down]);

      await world.tick("10:00:00");

      expect(world.attempts).toBe(3);
      expect(await world.status()).toBe("down");
    });

    it("waits a few seconds between attempts", async () => {
      const world = await watch({ retries: 2 }, [down]);

      await world.tick("10:00:00");

      expect(world.waits).toEqual([3000, 3000]);
    });

    it("keeps the monitor up when a retry succeeds", async () => {
      const world = await watch({ retries: 2 }, [down, down, up]);

      await world.tick("10:00:00");

      expect(world.attempts).toBe(3);
      expect(await world.monitor()).toMatchObject({ status: "up", lastMessage: "HTTP 200" });
      expect(await world.incidents()).toEqual([]);
    });

    it("stops retrying at the first success", async () => {
      const world = await watch({ retries: 3 }, [down, up]);

      await world.tick("10:00:00");

      expect(world.attempts).toBe(2);
    });

    it("stores one result per check, however many attempts it took", async () => {
      const world = await watch({ retries: 2 }, [down]);

      await world.tick("10:00:00");

      expect(await world.checks()).toEqual([
        { status: "down", latencyMs: 180, message: "HTTP 503", checkedAt: at("10:00:00") },
      ]);
    });

    it("goes down on the first failure when the monitor has no retries", async () => {
      const world = await watch({ retries: 0 }, [down]);

      await world.tick("10:00:00");

      expect(world.attempts).toBe(1);
      expect(world.waits).toEqual([]);
      expect(await world.status()).toBe("down");
    });

    it("retries twice unless the monitor says otherwise", async () => {
      const world = await watch({}, [down]);

      await world.tick("10:00:00");

      expect(world.attempts).toBe(3);
    });

    it("retries a check that blows up, like any other failure", async () => {
      const created = await createMonitor(
        testDb.db,
        { url: "https://example.com", retries: 1 },
        { now: at("10:00:00") },
      );
      let attempts = 0;

      await runTick(testDb.db, {
        source: "worker",
        now: at("10:00:00"),
        runCheck: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error("socket exploded");
          return up;
        },
        wait: async () => {},
      });

      expect(created.ok).toBe(true);
      expect(attempts).toBe(2);
      expect(await listMonitors(testDb.db)).toEqual([expect.objectContaining({ status: "up" })]);
    });

    it("brings the monitor back up with the first successful check", async () => {
      const world = await watch({ retries: 2 }, [down, down, down, up]);

      await world.tick("10:00:00");
      expect(await world.status()).toBe("down");

      await world.tick("10:00:30");
      expect(world.attempts).toBe(4);
      expect(await world.status()).toBe("up");
    });
  });

  describe("incidents", () => {
    it("opens an incident when the monitor goes down, with the reason", async () => {
      const world = await watch({ retries: 0 }, [up, down]);

      await world.tick("10:00:00");
      await world.tick("10:00:30");

      expect(await world.incidents()).toEqual([
        { startedAt: at("10:00:30"), resolvedAt: null, durationSeconds: null, reason: "HTTP 503" },
      ]);
    });

    it("keeps a single incident open while the monitor stays down", async () => {
      const world = await watch({ retries: 0 }, [down]);

      await world.tick("10:00:00");
      await world.tick("10:00:30");
      await world.tick("10:01:00");

      expect(await world.incidents()).toEqual([
        expect.objectContaining({ startedAt: at("10:00:00"), resolvedAt: null }),
      ]);
    });

    it("closes the incident on recovery and records how long it lasted", async () => {
      const world = await watch({ retries: 0 }, [down, down, up]);

      await world.tick("10:00:00");
      await world.tick("10:00:30");
      await world.tick("10:01:00");

      expect(await world.incidents()).toEqual([
        {
          startedAt: at("10:00:00"),
          resolvedAt: at("10:01:00"),
          durationSeconds: 60,
          reason: "HTTP 503",
        },
      ]);
    });

    it("opens a new incident each time the monitor goes down again", async () => {
      const world = await watch({ retries: 0 }, [down, up, down]);

      await world.tick("10:00:00");
      await world.tick("10:00:30");
      await world.tick("10:01:00");

      expect(await world.incidents()).toEqual([
        expect.objectContaining({ startedAt: at("10:00:00"), resolvedAt: at("10:00:30") }),
        expect.objectContaining({ startedAt: at("10:01:00"), resolvedAt: null }),
      ]);
    });

    it("does not open an incident for a failure that a retry clears", async () => {
      const world = await watch({ retries: 1 }, [down, up]);

      await world.tick("10:00:00");

      expect(await world.incidents()).toEqual([]);
    });
  });

  describe("degraded", () => {
    const slow: CheckOutcome = { status: "up", latencyMs: 2500, message: "HTTP 200" };
    const expiring = (when: string): CheckOutcome => ({
      ...up,
      certificateExpiresAt: new Date(when),
    });

    it("is degraded when the response is slower than the monitor's threshold", async () => {
      const world = await watch({ slowThresholdMs: 2000 }, [slow]);

      await world.tick("10:00:00");

      expect(await world.monitor()).toMatchObject({
        status: "degraded",
        lastLatencyMs: 2500,
        lastMessage: "HTTP 200, but slower than 2000 ms",
      });
      expect(await world.checks()).toEqual([expect.objectContaining({ status: "degraded" })]);
    });

    it("is up when the response takes exactly the threshold", async () => {
      const world = await watch({ slowThresholdMs: 2500 }, [slow]);

      await world.tick("10:00:00");

      expect(await world.monitor()).toMatchObject({ status: "up", lastMessage: "HTTP 200" });
    });

    it("never counts a response as slow when the monitor has no threshold", async () => {
      const world = await watch({}, [{ ...slow, latencyMs: 59_000 }]);

      await world.tick("10:00:00");

      expect(await world.status()).toBe("up");
    });

    it("is degraded when the certificate expires within the monitor's threshold in days", async () => {
      const world = await watch({ certExpiryDays: 14 }, [expiring("2026-12-30T22:00:00Z")]);

      await world.tick("10:00:00");

      expect(await world.monitor()).toMatchObject({
        status: "degraded",
        lastMessage: "HTTP 200, but the certificate expires in 5 days",
      });
    });

    it("is up when the certificate expires later than the threshold", async () => {
      const world = await watch({ certExpiryDays: 14 }, [expiring("2027-01-08T10:00:01Z")]);

      await world.tick("10:00:00");

      expect(await world.status()).toBe("up");
    });

    it("warns about certificates 14 days ahead unless the monitor says otherwise", async () => {
      const world = await watch({}, [expiring("2027-01-08T09:59:59Z")]);

      await world.tick("10:00:00");

      expect(await world.status()).toBe("degraded");
    });

    it("says so when the certificate expires within a day", async () => {
      const world = await watch({}, [expiring("2026-12-25T18:00:00Z")]);

      await world.tick("10:00:00");

      expect((await world.monitor()).lastMessage).toBe(
        "HTTP 200, but the certificate expires in less than a day",
      );
    });

    it("gives both reasons when the response is slow and the certificate is expiring", async () => {
      const world = await watch({ slowThresholdMs: 1000 }, [
        { ...slow, certificateExpiresAt: new Date("2026-12-27T10:00:00Z") },
      ]);

      await world.tick("10:00:00");

      expect((await world.monitor()).lastMessage).toBe(
        "HTTP 200, but slower than 1000 ms and the certificate expires in 2 days",
      );
    });

    it("does not open an incident", async () => {
      const world = await watch({ slowThresholdMs: 2000 }, [up, slow]);

      await world.tick("10:00:00");
      await world.tick("10:00:30");

      expect(await world.status()).toBe("degraded");
      expect(await world.incidents()).toEqual([]);
    });

    it("does not retry: the service answered", async () => {
      const world = await watch({ slowThresholdMs: 2000, retries: 2 }, [slow]);

      await world.tick("10:00:00");

      expect(world.attempts).toBe(1);
    });

    it("closes the incident when a down monitor comes back slow: it is no longer down", async () => {
      const world = await watch({ slowThresholdMs: 2000, retries: 0 }, [down, slow]);

      await world.tick("10:00:00");
      await world.tick("10:00:30");

      expect(await world.status()).toBe("degraded");
      expect(await world.incidents()).toEqual([
        expect.objectContaining({ resolvedAt: at("10:00:30"), durationSeconds: 30 }),
      ]);
    });

    it("returns to up when the response is fast again", async () => {
      const world = await watch({ slowThresholdMs: 2000 }, [slow, up]);

      await world.tick("10:00:00");
      await world.tick("10:00:30");

      expect(await world.status()).toBe("up");
    });
  });

  describe("paused", () => {
    it("does not check a paused monitor", async () => {
      const world = await watch({}, [up]);
      await world.tick("10:00:00");

      await pauseMonitor(testDb.db, world.id, { now: at("10:00:10") });
      await world.tick("10:00:30");
      await world.tick("10:05:00");

      expect(world.attempts).toBe(1);
      expect(await world.status()).toBe("paused");
    });

    it("goes back to pending when resumed, and is checked on the next tick", async () => {
      const world = await watch({}, [up]);
      await world.tick("10:00:00");
      await pauseMonitor(testDb.db, world.id, { now: at("10:00:10") });

      await resumeMonitor(testDb.db, world.id, { now: at("10:00:12") });
      expect(await world.status()).toBe("pending");

      await world.tick("10:00:15");
      expect(world.attempts).toBe(2);
      expect(await world.status()).toBe("up");
    });

    it("closes the open incident when a down monitor is paused: nobody is watching any more", async () => {
      const world = await watch({ retries: 0 }, [down]);
      await world.tick("10:00:00");

      await pauseMonitor(testDb.db, world.id, { now: at("10:00:20") });

      expect(await world.incidents()).toEqual([
        expect.objectContaining({ resolvedAt: at("10:00:20"), durationSeconds: 20 }),
      ]);
    });

    it("drops the result of a check that was running when the monitor was paused", async () => {
      const created = await createMonitor(
        testDb.db,
        { url: "https://example.com", retries: 0 },
        { now: at("10:00:00") },
      );
      const id = (created as { id: string }).id;

      await runTick(testDb.db, {
        source: "worker",
        now: at("10:00:00"),
        runCheck: async () => {
          await pauseMonitor(testDb.db, id, { now: at("10:00:01") });
          return down;
        },
      });

      expect(await listMonitors(testDb.db)).toEqual([
        expect.objectContaining({ status: "paused" }),
      ]);
      expect(await listChecks(testDb.db, id)).toEqual([]);
      expect(await listIncidents(testDb.db, id)).toEqual([]);
    });

    it("leaves a monitor that is not paused alone when resumed", async () => {
      const world = await watch({}, [up]);
      await world.tick("10:00:00");

      await resumeMonitor(testDb.db, world.id, { now: at("10:00:10") });

      expect(await world.status()).toBe("up");
    });
  });
});
