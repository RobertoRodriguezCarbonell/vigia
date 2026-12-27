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
  type HttpCheckRequest,
  type HttpMonitor,
  listMonitors,
  runTick,
  testMonitor,
  updateMonitor,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);
const up: CheckOutcome = { status: "up", latencyMs: 20, message: "HTTP 200" };
const down: CheckOutcome = { status: "down", latencyMs: 20, message: "HTTP 401" };

describe("an HTTP monitor that signs in", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.monitors);
    await testDb.db.delete(schema.notificationChannels);
    await testDb.db.delete(schema.settings);
  });

  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    await testDb.destroy();
  });

  async function create(input: Parameters<typeof createMonitor>[1]) {
    const result = await createMonitor(testDb.db, input, { now: at("10:00:00") });
    if (!result.ok) throw new Error(`Invalid monitor: ${result.invalid.join(", ")}`);
    return result.id;
  }
  const read = async (id: string) => (await getMonitor(testDb.db, id)) as HttpMonitor;
  const storedConfig = async (id: string) => {
    const [row] = await testDb.db
      .select({ config: schema.monitors.config })
      .from(schema.monitors)
      .where(eq(schema.monitors.id, id));
    return JSON.stringify(row?.config);
  };
  /** What the next tick asks of the network, answering every check with the outcome. */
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
    return requests as HttpCheckRequest[];
  }

  describe("creating one", () => {
    it("takes a username and a password, and signs in with them", async () => {
      const id = await create({
        url: "https://shop.example.com/admin",
        username: " ana ",
        password: " s3cret word ",
      });

      expect(await read(id)).toMatchObject({
        url: "https://shop.example.com/admin",
        address: "https://shop.example.com/admin",
        username: "ana",
      });
      // The password is sent as it was typed, spaces and all.
      expect(await requestsOfTick("10:00:05")).toMatchObject([
        {
          url: "https://shop.example.com/admin",
          basicAuth: { username: "ana", password: " s3cret word " },
        },
      ]);
    });

    it("stores the password encrypted, and never hands it back", async () => {
      const id = await create({
        url: "https://shop.example.com",
        username: "ana",
        password: "s3cret-word",
      });

      const stored = await storedConfig(id);
      expect(stored).toContain('"username":"ana"');
      expect(stored).toMatch(/"password":"v1\./);
      expect(stored).not.toContain("s3cret-word");
      expect(JSON.stringify(await listMonitors(testDb.db))).not.toContain("s3cret-word");
    });

    it("takes a login typed in the address out of it", async () => {
      const id = await create({ url: "https://ana:s3cret%40word@shop.example.com/admin" });

      expect(await read(id)).toMatchObject({
        name: "shop.example.com",
        url: "https://shop.example.com/admin",
        address: "https://shop.example.com/admin",
        username: "ana",
      });
      const stored = await storedConfig(id);
      expect(stored).not.toContain("s3cret");
      expect(stored).toContain('"url":"https://shop.example.com/admin"');
      expect(await requestsOfTick("10:00:05")).toMatchObject([
        {
          url: "https://shop.example.com/admin",
          basicAuth: { username: "ana", password: "s3cret@word" },
        },
      ]);
    });

    it("goes by the fields when the address has a login too", async () => {
      const id = await create({
        url: "https://old:old-word@shop.example.com",
        username: "ana",
        password: "s3cret-word",
      });

      expect(await requestsOfTick("10:00:05")).toMatchObject([
        {
          url: "https://shop.example.com/",
          basicAuth: { username: "ana", password: "s3cret-word" },
        },
      ]);
      expect(await storedConfig(id)).not.toContain("old");
    });

    it("signs in with nothing when it is given no username", async () => {
      await create({ url: "https://shop.example.com" });

      expect(await requestsOfTick("10:00:05")).toMatchObject([{ basicAuth: null }]);
      expect((await listMonitors(testDb.db))[0]).toMatchObject({ username: null });
    });

    it("refuses a password with nobody to sign in as, and a username that cannot be one", async () => {
      const attempts = [
        [{ password: "s3cret-word" }, ["username"]],
        [{ username: "ana:admin", password: "s3cret-word" }, ["username"]],
        [{ username: "x".repeat(201) }, ["username"]],
        [{ username: "ana", password: "x".repeat(501) }, ["password"]],
      ] as const;
      for (const [input, invalid] of attempts) {
        const result = await createMonitor(testDb.db, {
          url: "https://shop.example.com",
          ...input,
        });
        expect(result, JSON.stringify(input).slice(0, 60)).toEqual({ ok: false, invalid });
      }
      expect(await listMonitors(testDb.db)).toEqual([]);
    });
  });

  describe("changing one", () => {
    const signedIn = () =>
      create({ url: "https://shop.example.com", username: "ana", password: "s3cret-word" });

    it("keeps the saved password when the field is left blank", async () => {
      const id = await signedIn();

      await updateMonitor(
        testDb.db,
        id,
        { url: "https://shop.example.com/health", username: "ana", password: "" },
        { now: at("10:01:00") },
      );

      expect(await requestsOfTick("10:01:05")).toMatchObject([
        {
          url: "https://shop.example.com/health",
          basicAuth: { username: "ana", password: "s3cret-word" },
        },
      ]);
    });

    it("keeps it when the address changes within the same site", async () => {
      const id = await signedIn();

      const result = await updateMonitor(
        testDb.db,
        id,
        { url: "https://shop.example.com/another/page?x=1", username: "ana" },
        { now: at("10:01:00") },
      );

      expect(result).toEqual({ ok: true });
      expect(await requestsOfTick("10:01:05")).toMatchObject([
        { basicAuth: { username: "ana", password: "s3cret-word" } },
      ]);
    });

    it("does not send the saved password to another site: it asks for it again", async () => {
      const id = await signedIn();
      const elsewhere = [
        "https://evil.example.net",
        "https://shop.example.com:8443",
        "http://shop.example.com",
        "https://sub.shop.example.com",
      ];

      for (const url of elsewhere) {
        const result = await updateMonitor(testDb.db, id, { url, username: "ana", password: "" });
        expect(result, url).toEqual({ ok: false, invalid: ["password"] });
      }

      // Nothing changed: it is still the monitor it was, with its password.
      expect(await read(id)).toMatchObject({ url: "https://shop.example.com/" });
      expect(await requestsOfTick("10:00:05")).toMatchObject([
        { url: "https://shop.example.com/", basicAuth: { password: "s3cret-word" } },
      ]);
    });

    it("does not take a saved address it cannot compare for the same site", async () => {
      const id = await signedIn();
      // As no form would save it: an address that cannot be read back.
      const [row] = await testDb.db
        .select({ config: schema.monitors.config })
        .from(schema.monitors)
        .where(eq(schema.monitors.id, id));
      await testDb.db
        .update(schema.monitors)
        .set({ config: { ...(row?.config as schema.HttpMonitorConfig), url: "not an address" } })
        .where(eq(schema.monitors.id, id));

      const result = await updateMonitor(testDb.db, id, {
        url: "https://evil.example.net",
        username: "ana",
        password: "",
      });

      expect(result).toEqual({ ok: false, invalid: ["password"] });
    });

    it("compares a long address in another alphabet as it is saved, not as it was typed", async () => {
      // Short as typed, long once written out: each letter takes six characters.
      const path = "ñ".repeat(210);
      const typed = `https://shop.example.com/${path}`;
      const id = await create({ url: typed, username: "ana", password: "s3cret-word" });
      expect((await read(id)).url.length).toBeGreaterThan(1000);

      const kept = await updateMonitor(testDb.db, id, { url: typed, username: "ana" });
      const moved = await updateMonitor(testDb.db, id, {
        url: `https://evil.example.net/${path}`,
        username: "ana",
      });

      expect(kept).toEqual({ ok: true });
      expect(moved).toEqual({ ok: false, invalid: ["password"] });
    });

    it("refuses an address that is too long once it is written out", async () => {
      const result = await createMonitor(testDb.db, {
        url: `https://shop.example.com/${"ñ".repeat(400)}`,
      });

      expect(result).toEqual({ ok: false, invalid: ["url"] });
    });

    it("asks for the password again when the username changes", async () => {
      const id = await signedIn();

      const result = await updateMonitor(testDb.db, id, {
        url: "https://shop.example.com",
        username: "admin",
        password: "",
      });

      expect(result).toEqual({ ok: false, invalid: ["password"] });
      expect(await read(id)).toMatchObject({ username: "ana" });
    });

    it("can be pointed at another site with its password typed again, or with none", async () => {
      const id = await signedIn();

      const retyped = await updateMonitor(testDb.db, id, {
        url: "https://other.example.net",
        username: "ana",
        password: "another-word",
      });
      const noLogin = await updateMonitor(
        testDb.db,
        id,
        { url: "https://third.example.org", username: "" },
        { now: at("10:01:00") },
      );

      expect(retyped).toEqual({ ok: true });
      expect(noLogin).toEqual({ ok: true });
      expect(await requestsOfTick("10:01:05")).toMatchObject([
        { url: "https://third.example.org/", basicAuth: null },
      ]);
    });

    it("takes a new password when one is typed", async () => {
      const id = await signedIn();

      await updateMonitor(
        testDb.db,
        id,
        { url: "https://shop.example.com", username: "ana", password: "another-word" },
        { now: at("10:01:00") },
      );

      expect(await requestsOfTick("10:01:05")).toMatchObject([
        { basicAuth: { username: "ana", password: "another-word" } },
      ]);
      expect(await storedConfig(id)).not.toContain("another-word");
    });

    it("stops signing in when the username is taken away", async () => {
      const id = await signedIn();

      await updateMonitor(
        testDb.db,
        id,
        { url: "https://shop.example.com", username: " ", password: "" },
        { now: at("10:01:00") },
      );

      expect(await requestsOfTick("10:01:05")).toMatchObject([{ basicAuth: null }]);
      expect(await storedConfig(id)).not.toContain("basicAuth");
    });
  });

  it("can be tried out with the saved password of the monitor being changed", async () => {
    const id = await create({
      url: "https://shop.example.com",
      username: "ana",
      password: "s3cret-word",
    });
    const requests: CheckRequest[] = [];
    const runCheck = async (request: CheckRequest) => {
      requests.push(request);
      return up;
    };

    await testMonitor(
      { url: "https://shop.example.com", username: "ana", password: "" },
      { runCheck, saved: { db: testDb.db, monitorId: id } },
    );

    expect(requests).toMatchObject([{ basicAuth: { username: "ana", password: "s3cret-word" } }]);
  });

  it("is not tried out against another site with the saved password", async () => {
    const id = await create({
      url: "https://shop.example.com",
      username: "ana",
      password: "s3cret-word",
    });
    const requests: CheckRequest[] = [];

    const result = await testMonitor(
      { url: "https://evil.example.net", username: "ana", password: "" },
      {
        runCheck: async (request) => {
          requests.push(request);
          return up;
        },
        saved: { db: testDb.db, monitorId: id },
      },
    );

    expect(result).toEqual({ ok: false, invalid: ["password"] });
    expect(requests).toEqual([]);
  });

  it("tells the channels where it is without the login", async () => {
    const channel = await createChannel(testDb.db, {
      type: "webhook",
      config: { url: "http://127.0.0.1:9/hook" },
    });
    if (!channel.ok) throw new Error("Invalid channel");
    await create({
      url: "https://ana:s3cret-word@shop.example.com",
      retries: 0,
      channelIds: [channel.id],
    });

    await requestsOfTick("10:00:05", down);

    const [delivery] = await listDeliveries(testDb.db);
    expect(delivery?.notification.monitor.url).toBe("https://shop.example.com/");
    expect(JSON.stringify(delivery)).not.toContain("s3cret-word");
  });

  it("goes down, and says why, when the key the password was saved with is gone", async () => {
    const id = await create({
      url: "https://shop.example.com",
      username: "ana",
      password: "s3cret-word",
      retries: 0,
    });
    vi.stubEnv("VIGIA_SECRET", "another-secret-of-at-least-32-characters");

    await requestsOfTick("10:00:05");

    const monitor = await read(id);
    expect(monitor.status).toBe("down");
    expect(monitor.lastMessage).toMatch(/password cannot be read: VIGIA_SECRET/);
  });

  describe("one saved before logins had a place of their own", () => {
    /** As it was stored then: the login in the address, in the clear. */
    async function legacy() {
      const [row] = await testDb.db
        .insert(schema.monitors)
        .values({
          name: "Shop",
          type: "http",
          config: {
            url: "https://ana:s3cret-word@shop.example.com/admin",
            acceptedStatusCodes: "200-299",
            expectedText: null,
          },
          intervalSeconds: 60,
          timeoutSeconds: 10,
          nextCheckAt: at("10:00:00"),
          createdAt: at("10:00:00"),
        })
        .returning({ id: schema.monitors.id });
      return (row as { id: string }).id;
    }

    it("is never shown with its login", async () => {
      const id = await legacy();

      const monitor = await read(id);
      expect(monitor).toMatchObject({
        url: "https://shop.example.com/admin",
        address: "https://shop.example.com/admin",
        username: "ana",
      });
      expect(JSON.stringify(await listMonitors(testDb.db))).not.toContain("s3cret-word");
    });

    it("has its login taken out of the address and encrypted by the engine, by itself", async () => {
      const id = await legacy();
      expect(await storedConfig(id)).toContain("s3cret-word");

      // The first tick of a day does the housekeeping.
      const requests = await requestsOfTick("10:00:05");

      const stored = await storedConfig(id);
      expect(stored).not.toContain("s3cret-word");
      expect(stored).toContain('"url":"https://shop.example.com/admin"');
      expect(JSON.parse(stored).basicAuth).toEqual({
        username: "ana",
        password: expect.stringMatching(/^v1\./),
      });
      // Checked with the login it had, before and after.
      expect(requests).toMatchObject([
        {
          url: "https://shop.example.com/admin",
          basicAuth: { username: "ana", password: "s3cret-word" },
        },
      ]);
      expect(await requestsOfTick("10:01:05")).toMatchObject([
        { basicAuth: { username: "ana", password: "s3cret-word" } },
      ]);
    });

    it("keeps its password when it is saved again from the form, which sends none", async () => {
      const id = await legacy();
      const { url, username } = await read(id);

      await updateMonitor(
        testDb.db,
        id,
        { url, username: username ?? undefined, password: "" },
        { now: at("10:01:00") },
      );

      expect(await storedConfig(id)).not.toContain("s3cret-word");
      expect(await requestsOfTick("10:01:05")).toMatchObject([
        { basicAuth: { username: "ana", password: "s3cret-word" } },
      ]);
    });
  });
});
