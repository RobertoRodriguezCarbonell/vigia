import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { createChannel, listDeliveries } from "@vigia/notify";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CheckOutcome,
  type CheckRequest,
  createMonitor,
  getMonitor,
  listIncidents,
  listMonitors,
  runTick,
  testMonitor,
  updateMonitor,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);
const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379";

const SHOP_DB = "postgres://shop:s3cret-word@db.example.com:5432/shop?sslmode=require";
const up: CheckOutcome = { status: "up", latencyMs: 4, message: "Connected and answered a query" };
const down: CheckOutcome = { status: "down", latencyMs: null, message: "Could not connect" };

describe("Postgres and Redis monitors", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.monitors);
    await testDb.db.delete(schema.notificationChannels);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  async function create(input: Parameters<typeof createMonitor>[1]) {
    const result = await createMonitor(testDb.db, input, { now: at("10:00:00") });
    if (!result.ok) throw new Error(`Invalid monitor: ${result.invalid.join(", ")}`);
    return result.id;
  }

  /** What one tick asks the network for, answering every check with the given outcome. */
  async function requestsOfTick(time: string, outcome: CheckOutcome = up) {
    const requests: CheckRequest[] = [];
    await runTick(testDb.db, {
      source: "worker",
      now: at(time),
      wait: async () => {},
      runCheck: async (request) => {
        requests.push(request);
        return outcome;
      },
    });
    return requests;
  }

  const storedConfig = async (id: string) => {
    const [row] = await testDb.db
      .select({ config: schema.monitors.config })
      .from(schema.monitors)
      .where(eq(schema.monitors.id, id));
    return JSON.stringify(row?.config);
  };

  describe("creating one", () => {
    it("needs only a connection string, and shows it without the password", async () => {
      await create({ type: "postgres", connectionString: SHOP_DB });

      expect(await listMonitors(testDb.db)).toEqual([
        {
          id: expect.any(String),
          type: "postgres",
          name: "db.example.com:5432",
          address: "postgres://shop@db.example.com:5432/shop",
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

    it("stores the connection string encrypted, with nothing of it in the clear", async () => {
      const id = await create({ type: "postgres", connectionString: SHOP_DB });

      const stored = await storedConfig(id);
      expect(stored).toMatch(/^\{"sealed":"v1\./);
      for (const part of ["s3cret-word", "db.example.com", "shop", "postgres"]) {
        expect(stored, part).not.toContain(part);
      }
    });

    it("never hands the password back", async () => {
      const id = await create({
        type: "redis",
        connectionString: "redis://default:s3cret-word@cache.example.com:6380/2",
      });

      const monitor = await getMonitor(testDb.db, id);
      expect(monitor).toMatchObject({
        type: "redis",
        name: "cache.example.com:6380",
        address: "redis://default@cache.example.com:6380/2",
      });
      expect(JSON.stringify(monitor)).not.toContain("s3cret-word");
    });

    it("accepts the ways a connection string of each type can start", async () => {
      const accepted = [
        ["postgres", "postgres://db.example.com/shop"],
        ["postgres", "postgresql://db.example.com/shop"],
        ["redis", "redis://cache.example.com"],
        ["redis", "rediss://:s3cret-word@cache.example.com:6380"],
      ] as const;
      for (const [type, connectionString] of accepted) {
        const result = await createMonitor(testDb.db, { type, connectionString });
        expect(result, connectionString).toMatchObject({ ok: true });
      }
    });

    it("refuses what is not a connection string of that type", async () => {
      const refused = [
        ["postgres", undefined],
        ["postgres", "  "],
        ["postgres", "db.example.com"],
        ["postgres", "redis://cache.example.com"],
        ["postgres", "https://example.com"],
        ["postgres", "postgres:///shop"],
        ["postgres", "postgres://db.example.com/shop?sslmode=sometimes"],
        ["postgres", "postgres://db.example.com/shop?ssl=maybe"],
        ["redis", "postgres://db.example.com/shop"],
        ["redis", "cache.example.com:6379"],
      ] as const;
      for (const [type, connectionString] of refused) {
        const result = await createMonitor(testDb.db, { type, connectionString });
        expect(result, `${type} ${connectionString}`).toEqual({
          ok: false,
          invalid: ["connectionString"],
        });
      }
      expect(await listMonitors(testDb.db)).toEqual([]);
    });
  });

  it("is checked with the whole connection string and the monitor's timeout", async () => {
    await create({ type: "postgres", connectionString: SHOP_DB, timeoutSeconds: 4 });
    await create({ type: "redis", connectionString: "redis://:s3cret-word@cache.example.com" });

    const requests = await requestsOfTick("10:00:05");

    expect(requests).toEqual([
      { type: "postgres", url: SHOP_DB, timeoutMs: 4000 },
      { type: "redis", url: "redis://:s3cret-word@cache.example.com", timeoutMs: 10000 },
    ]);
  });

  describe("changing one", () => {
    it("keeps the saved connection string when the field is left blank", async () => {
      const id = await create({ type: "postgres", connectionString: SHOP_DB });

      const result = await updateMonitor(
        testDb.db,
        id,
        { type: "postgres", connectionString: " ", name: "Shop database", timeoutSeconds: 3 },
        { now: at("10:01:00") },
      );

      expect(result).toEqual({ ok: true });
      expect(await getMonitor(testDb.db, id)).toMatchObject({
        name: "Shop database",
        address: "postgres://shop@db.example.com:5432/shop",
      });
      expect(await requestsOfTick("10:01:05")).toEqual([
        { type: "postgres", url: SHOP_DB, timeoutMs: 3000 },
      ]);
    });

    it("takes a new connection string when one is typed", async () => {
      const id = await create({ type: "postgres", connectionString: SHOP_DB });
      const moved = "postgres://shop:another-word@replica.example.com/shop";

      await updateMonitor(testDb.db, id, { type: "postgres", connectionString: moved });

      expect(await getMonitor(testDb.db, id)).toMatchObject({
        address: "postgres://shop@replica.example.com/shop",
      });
      expect(await storedConfig(id)).not.toContain("another-word");
    });

    it("does not lend a connection string to a monitor of another type", async () => {
      const id = await create({ type: "postgres", connectionString: SHOP_DB });

      const result = await updateMonitor(testDb.db, id, { type: "redis" });

      expect(result).toEqual({ ok: false, invalid: ["connectionString"] });
      expect(await getMonitor(testDb.db, id)).toMatchObject({ type: "postgres" });
    });
  });

  describe("trying one out", () => {
    it("runs the check with what was typed, and stores nothing", async () => {
      const requests: CheckRequest[] = [];

      const result = await testMonitor(
        { type: "redis", connectionString: "redis://:s3cret-word@cache.example.com" },
        {
          runCheck: async (request) => {
            requests.push(request);
            return { status: "up", latencyMs: 2, message: "PONG" };
          },
        },
      );

      expect(result).toEqual({
        ok: true,
        check: { status: "up", latencyMs: 2, message: "PONG" },
      });
      expect(requests).toEqual([
        { type: "redis", url: "redis://:s3cret-word@cache.example.com", timeoutMs: 10000 },
      ]);
      expect(await listMonitors(testDb.db)).toEqual([]);
    });

    it("uses the saved connection string of the monitor being changed when none is typed", async () => {
      const id = await create({ type: "postgres", connectionString: SHOP_DB });
      const requests: CheckRequest[] = [];
      const runCheck = async (request: CheckRequest) => {
        requests.push(request);
        return up;
      };

      await testMonitor(
        { type: "postgres" },
        { runCheck, saved: { db: testDb.db, monitorId: id } },
      );
      const withoutOne = await testMonitor({ type: "postgres" }, { runCheck });

      expect(requests).toEqual([{ type: "postgres", url: SHOP_DB, timeoutMs: 10000 }]);
      expect(withoutOne).toEqual({ ok: false, invalid: ["connectionString"] });
    });
  });

  it("tells the channels where it is without the password", async () => {
    const channel = await createChannel(testDb.db, {
      type: "webhook",
      config: { url: "http://127.0.0.1:9/hook" },
    });
    if (!channel.ok) throw new Error("Invalid channel");
    const id = await create({
      type: "postgres",
      connectionString: SHOP_DB,
      retries: 0,
      channelIds: [channel.id],
    });

    await requestsOfTick("10:00:05", down);

    const [delivery] = await listDeliveries(testDb.db);
    expect(delivery?.notification).toMatchObject({
      event: "down",
      monitor: {
        id,
        type: "postgres",
        url: "postgres://shop@db.example.com:5432/shop",
      },
    });
    expect(JSON.stringify(delivery)).not.toContain("s3cret-word");
  });

  it("goes down, and says why, when the key it was saved with is gone", async () => {
    const id = await create({ type: "postgres", connectionString: testDb.url, retries: 0 });
    vi.stubEnv("VIGIA_SECRET", "another-secret-of-at-least-32-characters");

    await runTick(testDb.db, { source: "worker", now: at("10:00:05") });

    const monitor = await getMonitor(testDb.db, id);
    expect(monitor).toMatchObject({ status: "down", address: "postgres://" });
    expect(monitor?.lastMessage).toMatch(/cannot be read: VIGIA_SECRET/);
  });

  it("watches a real Postgres and a real Redis like any monitor", async () => {
    const postgres = await create({
      type: "postgres",
      name: "Database",
      connectionString: testDb.url,
      intervalSeconds: 30,
      retries: 0,
    });
    const redis = await create({
      type: "redis",
      name: "Cache",
      connectionString: REDIS_URL,
      intervalSeconds: 30,
      retries: 0,
    });
    const tick = (time: string) => runTick(testDb.db, { source: "worker", now: at(time) });

    await tick("10:00:05");
    expect(await getMonitor(testDb.db, postgres)).toMatchObject({
      status: "up",
      lastMessage: "Connected and answered a query",
    });
    expect(await getMonitor(testDb.db, redis)).toMatchObject({ status: "up", lastMessage: "PONG" });

    // The database is asked for with a password that is no longer the right one.
    const wrong = new URL(testDb.url);
    wrong.password = "not-the-password";
    await updateMonitor(
      testDb.db,
      postgres,
      { type: "postgres", name: "Database", connectionString: wrong.toString(), retries: 0 },
      { now: at("10:00:30") },
    );
    await tick("10:00:35");
    expect(await getMonitor(testDb.db, postgres)).toMatchObject({ status: "down" });
    expect(await getMonitor(testDb.db, redis)).toMatchObject({ status: "up" });
    expect(await listIncidents(testDb.db, postgres)).toMatchObject([
      { reason: expect.stringMatching(/password authentication failed/), resolvedAt: null },
    ]);

    await updateMonitor(
      testDb.db,
      postgres,
      { type: "postgres", name: "Database", connectionString: testDb.url, retries: 0 },
      { now: at("10:01:00") },
    );
    await tick("10:01:05");
    expect(await getMonitor(testDb.db, postgres)).toMatchObject({ status: "up" });
    expect(await listIncidents(testDb.db, postgres)).toMatchObject([
      { resolvedAt: at("10:01:05"), durationSeconds: 30 },
    ]);
  });
});
