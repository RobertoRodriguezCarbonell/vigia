import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CheckOutcome,
  createMonitor,
  type HttpCheckRequest,
  listIncidentHistory,
  runTick,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

const up: CheckOutcome = { status: "up", latencyMs: 42, message: "HTTP 200" };
const down: CheckOutcome = { status: "down", latencyMs: null, message: "HTTP 503" };
const refused: CheckOutcome = { status: "down", latencyMs: null, message: "Connection refused" };

const SHOP = "https://shop.example.com/";
const BLOG = "https://blog.example.com/";

describe("the incident history of every monitor", () => {
  let testDb: TestDatabase;
  let shop: string;
  let blog: string;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.monitors);
    shop = await create({ url: SHOP, name: "Shop" });
    blog = await create({ url: BLOG, name: "Blog" });
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  async function create(input: Parameters<typeof createMonitor>[1]) {
    const result = await createMonitor(testDb.db, input, { now: at("09:00:00") });
    if (!result.ok) throw new Error(`Invalid monitor: ${result.invalid.join(", ")}`);
    return result.id;
  }

  /** Runs one tick at the given time, in which each monitor gets its own answer. */
  async function tick(time: string, answers: { shop: CheckOutcome; blog: CheckOutcome }) {
    await runTick(testDb.db, {
      source: "worker",
      now: at(time),
      runCheck: async (request) =>
        (request as HttpCheckRequest).url === SHOP ? answers.shop : answers.blog,
      wait: async () => {},
    });
  }

  it("is empty while nothing has gone down", async () => {
    await tick("10:00:00", { shop: up, blog: up });

    expect(await listIncidentHistory(testDb.db, { limit: 10 })).toEqual({
      open: [],
      resolved: [],
      more: false,
    });
  });

  it("tells the open incidents from the resolved ones, each with its monitor", async () => {
    await tick("10:00:00", { shop: down, blog: up });
    await tick("10:01:00", { shop: up, blog: up });
    await tick("10:02:00", { shop: up, blog: refused });

    const history = await listIncidentHistory(testDb.db, { limit: 10 });

    expect(history.open).toMatchObject([
      {
        monitorId: blog,
        monitorName: "Blog",
        startedAt: at("10:02:00"),
        resolvedAt: null,
        durationSeconds: null,
        reason: "Connection refused",
      },
    ]);
    expect(history.resolved).toMatchObject([
      {
        monitorId: shop,
        monitorName: "Shop",
        startedAt: at("10:00:00"),
        resolvedAt: at("10:01:00"),
        durationSeconds: 60,
        reason: "HTTP 503",
      },
    ]);
    expect(history.more).toBe(false);
  });

  it("gives every incident an id of its own", async () => {
    await tick("10:00:00", { shop: down, blog: down });
    await tick("10:01:00", { shop: up, blog: down });

    const { open, resolved } = await listIncidentHistory(testDb.db, { limit: 10 });
    const ids = [...open, ...resolved].map((incident) => incident.id);

    expect(new Set(ids).size).toBe(2);
  });

  it("lists the open incidents newest first", async () => {
    await tick("10:00:00", { shop: down, blog: up });
    await tick("10:01:00", { shop: down, blog: down });

    const { open } = await listIncidentHistory(testDb.db, { limit: 10 });

    expect(open.map((incident) => incident.monitorName)).toEqual(["Blog", "Shop"]);
  });

  describe("with more resolved incidents than fit on a page", () => {
    beforeEach(async () => {
      // Three outages of the shop, a minute each, and the blog down all along.
      await tick("10:00:00", { shop: down, blog: down });
      await tick("10:01:00", { shop: up, blog: down });
      await tick("10:02:00", { shop: down, blog: down });
      await tick("10:03:00", { shop: up, blog: down });
      await tick("10:04:00", { shop: down, blog: down });
      await tick("10:05:00", { shop: up, blog: down });
    });

    it("gives the newest resolved ones first and says there are more", async () => {
      const history = await listIncidentHistory(testDb.db, { limit: 2 });

      expect(history.resolved.map((incident) => incident.startedAt)).toEqual([
        at("10:04:00"),
        at("10:02:00"),
      ]);
      expect(history.more).toBe(true);
    });

    it("carries on from where the previous page ended", async () => {
      const history = await listIncidentHistory(testDb.db, { limit: 2, offset: 2 });

      expect(history.resolved.map((incident) => incident.startedAt)).toEqual([at("10:00:00")]);
      expect(history.more).toBe(false);
    });

    it("does not say there are more when the page ends with the last one", async () => {
      const history = await listIncidentHistory(testDb.db, { limit: 3 });

      expect(history.resolved).toHaveLength(3);
      expect(history.more).toBe(false);
    });

    it("gives the open incidents whole on every page: they are few and they matter now", async () => {
      const history = await listIncidentHistory(testDb.db, { limit: 2, offset: 2 });

      expect(history.open.map((incident) => incident.monitorName)).toEqual(["Blog"]);
    });
  });
});
