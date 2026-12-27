import { type AddressInfo, createServer, type Server } from "node:net";
import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { createChannel, listDeliveries } from "@vigia/notify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CheckRequest,
  createMonitor,
  getMonitor,
  listChecks,
  listIncidents,
  listMonitors,
  listUptime,
  runTick,
  testMonitor,
  updateMonitor,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

describe("TCP monitors", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.monitors);
    await testDb.db.delete(schema.notificationChannels);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  async function create(input: { host: string; port: number; [field: string]: unknown }) {
    const result = await createMonitor(
      testDb.db,
      { type: "tcp", ...input },
      { now: at("10:00:00") },
    );
    if (!result.ok) throw new Error(`Invalid monitor: ${result.invalid.join(", ")}`);
    return result.id;
  }

  describe("creating one", () => {
    it("needs only a host and a port, and is named after them", async () => {
      await create({ host: "db.example.com", port: 5432 });

      expect(await listMonitors(testDb.db)).toEqual([
        {
          id: expect.any(String),
          type: "tcp",
          name: "db.example.com:5432",
          address: "tcp://db.example.com:5432",
          host: "db.example.com",
          port: 5432,
          intervalSeconds: 60,
          timeoutSeconds: 10,
          retries: 2,
          slowThresholdMs: null,
          status: "pending",
          lastCheckedAt: null,
          lastLatencyMs: null,
          lastMessage: null,
        },
      ]);
    });

    it("keeps the settings every monitor has", async () => {
      const id = await create({
        host: "10.0.0.5",
        port: 6379,
        name: "Cache",
        intervalSeconds: 30,
        timeoutSeconds: 3,
        retries: 0,
        slowThresholdMs: 250,
      });

      expect(await getMonitor(testDb.db, id)).toMatchObject({
        name: "Cache",
        host: "10.0.0.5",
        port: 6379,
        intervalSeconds: 30,
        timeoutSeconds: 3,
        retries: 0,
        slowThresholdMs: 250,
      });
    });

    it("writes a host one way, however it was typed", async () => {
      const upperCase = await create({ host: "  DB.Example.COM ", port: 5432 });
      const bracketed = await create({ host: "[::1]", port: 5432 });

      expect(await getMonitor(testDb.db, upperCase)).toMatchObject({ host: "db.example.com" });
      expect(await getMonitor(testDb.db, bracketed)).toMatchObject({
        host: "::1",
        name: "[::1]:5432",
        address: "tcp://[::1]:5432",
      });
    });

    it("refuses a host that is not just a host", async () => {
      const hosts = [
        "",
        "tcp://example.com",
        "example.com:5432",
        "example.com/path",
        "user@example.com",
        "two words",
        "x".repeat(254),
      ];
      for (const host of hosts) {
        const result = await createMonitor(testDb.db, { type: "tcp", host, port: 80 });
        expect(result, host).toEqual({ ok: false, invalid: ["host"] });
      }
    });

    it("refuses a port that is not one", async () => {
      for (const port of [0, -1, 65536, 80.5, Number.NaN]) {
        const result = await createMonitor(testDb.db, { type: "tcp", host: "example.com", port });
        expect(result, String(port)).toEqual({ ok: false, invalid: ["port"] });
      }
    });

    it("reports every invalid field at once", async () => {
      const result = await createMonitor(testDb.db, {
        type: "tcp",
        host: "",
        port: 0,
        name: "x".repeat(101),
        retries: 9,
      });

      expect(result).toEqual({ ok: false, invalid: ["host", "port", "name", "retries"] });
      expect(await listMonitors(testDb.db)).toEqual([]);
    });
  });

  it("can be pointed somewhere else", async () => {
    const id = await create({ host: "old.example.com", port: 5432 });

    const result = await updateMonitor(testDb.db, id, {
      type: "tcp",
      host: "new.example.com",
      port: 5433,
      name: "Database",
    });

    expect(result).toEqual({ ok: true });
    expect(await getMonitor(testDb.db, id)).toMatchObject({
      type: "tcp",
      name: "Database",
      address: "tcp://new.example.com:5433",
    });
  });

  it("is checked with its host and port, and the monitor's timeout", async () => {
    await create({ host: "db.example.com", port: 5432, timeoutSeconds: 4 });
    const requests: CheckRequest[] = [];

    await runTick(testDb.db, {
      source: "worker",
      now: at("10:00:05"),
      runCheck: async (request) => {
        requests.push(request);
        return { status: "up", latencyMs: 3, message: "Port 5432 accepted the connection" };
      },
    });

    expect(requests).toEqual([
      { type: "tcp", host: "db.example.com", port: 5432, timeoutMs: 4000 },
    ]);
  });

  it("can be tried out before it is saved", async () => {
    const result = await testMonitor(
      { type: "tcp", host: "db.example.com", port: 5432, slowThresholdMs: 10 },
      {
        runCheck: async () => ({ status: "up", latencyMs: 25, message: "Port 5432 accepted" }),
      },
    );

    expect(result).toEqual({
      ok: true,
      check: {
        status: "degraded",
        latencyMs: 25,
        message: "Port 5432 accepted, but slower than 10 ms",
      },
    });
    expect(await testMonitor({ type: "tcp", host: "", port: 5432 })).toEqual({
      ok: false,
      invalid: ["host"],
    });
  });

  describe("against a real port", () => {
    let server: Server | undefined;
    let port: number;

    const listen = async (onPort = 0) => {
      const listener = createServer((socket) => socket.on("error", () => undefined));
      await new Promise<void>((resolve) => listener.listen(onPort, "127.0.0.1", resolve));
      server = listener;
      return (listener.address() as AddressInfo).port;
    };
    const stopListening = async () => {
      const listener = server;
      server = undefined;
      if (listener) await new Promise((resolve) => listener.close(resolve));
    };

    beforeEach(async () => {
      port = await listen();
    });

    afterAll(stopListening);

    it("goes down, opens an incident and tells the channels, then recovers like any monitor", async () => {
      const channel = await createChannel(testDb.db, {
        type: "webhook",
        config: { url: "http://127.0.0.1:9/hook" },
      });
      if (!channel.ok) throw new Error("Invalid channel");
      const id = await create({
        host: "127.0.0.1",
        port,
        name: "Database",
        intervalSeconds: 30,
        retries: 1,
        channelIds: [channel.id],
      });
      const waits: number[] = [];
      const tick = (time: string) =>
        runTick(testDb.db, {
          source: "worker",
          now: at(time),
          wait: async (ms) => {
            waits.push(ms);
          },
        });

      await tick("10:00:05");
      expect(await getMonitor(testDb.db, id)).toMatchObject({
        status: "up",
        lastMessage: `Port ${port} accepted the connection`,
      });

      await stopListening();
      await tick("10:00:35");
      expect(await getMonitor(testDb.db, id)).toMatchObject({
        status: "down",
        lastLatencyMs: null,
        lastMessage: "Could not connect (ECONNREFUSED)",
      });
      // The failure was tried once more before it counted.
      expect(waits).toEqual([3000]);
      expect(await listIncidents(testDb.db, id)).toMatchObject([
        { reason: "Could not connect (ECONNREFUSED)", resolvedAt: null },
      ]);

      await listen(port);
      await tick("10:01:05");
      expect(await getMonitor(testDb.db, id)).toMatchObject({ status: "up" });
      expect(await listIncidents(testDb.db, id)).toMatchObject([
        { resolvedAt: at("10:01:05"), durationSeconds: 30 },
      ]);

      expect((await listChecks(testDb.db, id)).map((check) => check.status)).toEqual([
        "up",
        "down",
        "up",
      ]);
      const deliveries = await listDeliveries(testDb.db);
      expect(deliveries.map((delivery) => delivery.notification.event).sort()).toEqual([
        "down",
        "recovered",
      ]);
      expect(deliveries[0]?.notification.monitor).toEqual({
        id,
        name: "Database",
        type: "tcp",
        url: `tcp://127.0.0.1:${port}`,
      });
      const uptime = (await listUptime(testDb.db, { now: at("10:02:00") })).get(id);
      expect(uptime?.availability["24h"]).toBeCloseTo(2 / 3);
      expect(uptime?.noOutageSince).toEqual(at("10:01:05"));
    });
  });
});
