import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { createChannel, listDeliveries } from "@vigia/notify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createMonitor,
  getMonitor,
  type HeartbeatMonitor,
  listChecks,
  listIncidents,
  listMonitors,
  pauseMonitor,
  recordHeartbeat,
  resumeMonitor,
  runTick,
  testMonitor,
  updateMonitor,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

describe("heartbeat monitors", () => {
  let testDb: TestDatabase;
  /** How many times a tick went out to check something. A heartbeat monitor never asks for it. */
  let networkCalls = 0;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    networkCalls = 0;
    await testDb.db.delete(schema.monitors);
    await testDb.db.delete(schema.notificationChannels);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  /** A nightly backup expected every 10 minutes, a minute late at most, created at 10:00. */
  async function watch(input: { [field: string]: unknown } = {}) {
    const result = await createMonitor(
      testDb.db,
      { type: "heartbeat", name: "Backup", intervalSeconds: 600, graceSeconds: 60, ...input },
      { now: at("10:00:00") },
    );
    if (!result.ok) throw new Error(`Invalid monitor: ${result.invalid.join(", ")}`);
    return result.id;
  }

  const read = async (id: string) => (await getMonitor(testDb.db, id)) as HeartbeatMonitor;
  const tick = (time: string) =>
    runTick(testDb.db, {
      source: "worker",
      now: at(time),
      runCheck: async () => {
        networkCalls++;
        return { status: "up", latencyMs: 1, message: "HTTP 200" };
      },
    });
  const beat = async (id: string, time: string) =>
    recordHeartbeat(testDb.db, (await read(id)).token, { now: at(time) });
  const statuses = async (id: string) =>
    (await listChecks(testDb.db, id)).map((check) => check.status);

  describe("creating one", () => {
    it("gets an address of its own that cannot be guessed", async () => {
      const first = await read(await watch());
      const second = await read(await watch({ name: "Report" }));

      expect(first.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
      expect(second.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
      expect(second.token).not.toBe(first.token);
    });

    it("waits for its first call, and keeps its address out of what the channels are told", async () => {
      await watch();

      expect(await listMonitors(testDb.db)).toEqual([
        {
          id: expect.any(String),
          type: "heartbeat",
          name: "Backup",
          address: "heartbeat",
          token: expect.any(String),
          intervalSeconds: 600,
          graceSeconds: 60,
          lastHeartbeatAt: null,
          timeoutSeconds: 10,
          retries: 0,
          slowThresholdMs: null,
          status: "pending",
          lastCheckedAt: null,
          lastLatencyMs: null,
          lastMessage: null,
        },
      ]);
    });

    it("needs a name, and a grace time that makes sense", async () => {
      const unnamed = await createMonitor(testDb.db, { type: "heartbeat", name: " " });
      const wrong = await createMonitor(testDb.db, {
        type: "heartbeat",
        name: "Backup",
        intervalSeconds: 5,
        graceSeconds: -1,
      });

      expect(unnamed).toEqual({ ok: false, invalid: ["name"] });
      expect(wrong).toEqual({ ok: false, invalid: ["intervalSeconds", "graceSeconds"] });
      for (const graceSeconds of [0, 86400]) {
        const result = await createMonitor(testDb.db, {
          type: "heartbeat",
          name: "Backup",
          graceSeconds,
        });
        expect(result, String(graceSeconds)).toMatchObject({ ok: true });
      }
    });

    it("has nothing to retry or to find slow", async () => {
      const id = await watch({ retries: 4, slowThresholdMs: 100 });

      expect(await read(id)).toMatchObject({ retries: 0, slowThresholdMs: null });
    });
  });

  describe("a call to its address", () => {
    it("brings it up at once, without waiting for a tick", async () => {
      const id = await watch();

      const result = await beat(id, "10:03:00");

      expect(result).toBe("recorded");
      expect(await read(id)).toMatchObject({
        status: "up",
        lastHeartbeatAt: at("10:03:00"),
        lastCheckedAt: at("10:03:00"),
        lastLatencyMs: null,
        lastMessage: "Heartbeat received",
      });
      expect(await statuses(id)).toEqual(["up"]);
    });

    it("is unknown when no heartbeat monitor has that token", async () => {
      const id = await watch();
      const http = await createMonitor(testDb.db, { url: "https://example.com" });
      if (!http.ok) throw new Error("Invalid monitor");

      const tokens = ["", "nope", "x".repeat(32), `${(await read(id)).token}x`, "'; drop table--"];
      for (const token of tokens) {
        expect(await recordHeartbeat(testDb.db, token), token).toBe("unknown");
      }
      expect(await read(id)).toMatchObject({ status: "pending", lastHeartbeatAt: null });
    });

    it("counts calls that come one right after another as one", async () => {
      const id = await watch();

      await beat(id, "10:03:00");
      await beat(id, "10:03:02");
      await beat(id, "10:03:04");
      await beat(id, "10:03:30");

      expect(await statuses(id)).toEqual(["up", "up"]);
      expect(await read(id)).toMatchObject({ lastHeartbeatAt: at("10:03:30") });
    });

    it("changes nothing while the monitor is paused", async () => {
      const id = await watch();
      await pauseMonitor(testDb.db, id, { now: at("10:01:00") });

      const result = await beat(id, "10:03:00");

      expect(result).toBe("paused");
      expect(await read(id)).toMatchObject({ status: "paused", lastHeartbeatAt: null });
      expect(await statuses(id)).toEqual([]);
    });
  });

  describe("on a tick", () => {
    it("stays as it is while the call is on time, grace included", async () => {
      const id = await watch();
      await beat(id, "10:03:00");

      // Expected by 10:13:00, a minute of grace: late from 10:14:00.
      await tick("10:10:00");
      await tick("10:13:59");

      expect(await read(id)).toMatchObject({ status: "up" });
      expect(await statuses(id)).toEqual(["up"]);
      expect(networkCalls).toBe(0);
    });

    it("goes down when the period and the grace time pass without a call", async () => {
      const id = await watch();
      await beat(id, "10:03:00");

      const summary = await tick("10:14:00");

      expect(summary).toEqual({ checked: 1, postponed: 0 });
      expect(await read(id)).toMatchObject({
        status: "down",
        lastLatencyMs: null,
        lastMessage: "No heartbeat since 2026-12-25T10:03:00.000Z",
      });
      expect(await listIncidents(testDb.db, id)).toMatchObject([
        { reason: "No heartbeat since 2026-12-25T10:03:00.000Z", startedAt: at("10:14:00") },
      ]);
      expect(networkCalls).toBe(0);
    });

    it("goes down when the first call never comes", async () => {
      const id = await watch();

      await tick("10:10:59");
      expect(await read(id)).toMatchObject({ status: "pending" });

      await tick("10:11:00");
      expect(await read(id)).toMatchObject({
        status: "down",
        lastMessage: "No heartbeat has arrived yet",
      });
    });

    it("says it is still down once per period, not on every tick", async () => {
      const id = await watch();

      await tick("10:11:00");
      await tick("10:11:05");
      await tick("10:15:00");
      await tick("10:21:00");

      expect(await statuses(id)).toEqual(["down", "down"]);
      expect(await listIncidents(testDb.db, id)).toHaveLength(1);
    });

    it("comes back up with the next call, which closes the incident", async () => {
      const id = await watch();
      await tick("10:11:00");

      await beat(id, "10:20:00");

      expect(await read(id)).toMatchObject({ status: "up", lastMessage: "Heartbeat received" });
      expect(await listIncidents(testDb.db, id)).toMatchObject([
        { startedAt: at("10:11:00"), resolvedAt: at("10:20:00"), durationSeconds: 540 },
      ]);
      // And it is watched again from that call: late from 10:31:00.
      await tick("10:30:59");
      expect(await read(id)).toMatchObject({ status: "up" });
      await tick("10:31:00");
      expect(await read(id)).toMatchObject({ status: "down" });
    });

    it("tells the channels when it goes down and when it recovers", async () => {
      const channel = await createChannel(testDb.db, {
        type: "webhook",
        config: { url: "http://127.0.0.1:9/hook" },
      });
      if (!channel.ok) throw new Error("Invalid channel");
      const id = await watch({ channelIds: [channel.id] });
      await beat(id, "10:03:00");

      await tick("10:14:00");
      await beat(id, "10:20:00");

      const notifications = (await listDeliveries(testDb.db)).map((d) => d.notification);
      expect(notifications).toMatchObject([
        { event: "down", monitor: { name: "Backup", type: "heartbeat", url: "heartbeat" } },
        { event: "recovered", message: "Heartbeat received" },
      ]);
      expect(JSON.stringify(notifications)).not.toContain((await read(id)).token);
    });
  });

  it("gets its whole time again when it is resumed", async () => {
    const id = await watch();
    await beat(id, "10:03:00");
    await pauseMonitor(testDb.db, id, { now: at("10:05:00") });

    await resumeMonitor(testDb.db, id, { now: at("11:00:00") });
    await tick("11:00:05");
    await tick("11:10:59");
    expect(await read(id)).toMatchObject({ status: "pending" });

    await tick("11:11:00");
    expect(await read(id)).toMatchObject({ status: "down" });
  });

  describe("changing one", () => {
    it("keeps its address, so the job that calls it does not have to change", async () => {
      const id = await watch();
      const { token } = await read(id);

      const result = await updateMonitor(
        testDb.db,
        id,
        { type: "heartbeat", name: "Nightly backup", intervalSeconds: 3600, graceSeconds: 300 },
        { now: at("10:05:00") },
      );

      expect(result).toEqual({ ok: true });
      expect(await read(id)).toMatchObject({
        name: "Nightly backup",
        token,
        intervalSeconds: 3600,
        graceSeconds: 300,
      });
    });

    it("gives it the new period and grace time before a call is missed", async () => {
      const id = await watch();

      await updateMonitor(
        testDb.db,
        id,
        { type: "heartbeat", name: "Backup", intervalSeconds: 3600, graceSeconds: 300 },
        { now: at("10:05:00") },
      );

      await tick("11:09:59");
      expect(await read(id)).toMatchObject({ status: "pending" });
      await tick("11:10:00");
      expect(await read(id)).toMatchObject({ status: "down" });
    });
  });

  it("has nothing to try out", async () => {
    const result = await testMonitor({ type: "heartbeat", name: "Backup" });

    expect(result).toMatchObject({
      ok: true,
      check: { status: "down", message: expect.stringMatching(/waits to be called/) },
    });
  });
});
