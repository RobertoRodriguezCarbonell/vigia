import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CheckOutcome,
  createMonitor,
  getPublicStatus,
  getStatusPageLogo,
  getStatusPageSettings,
  type HttpCheckRequest,
  looksLikeAddress,
  pauseMonitor,
  runTick,
  saveStatusPage,
  setStatusPageLogo,
  sniffLogoType,
  updateMonitor,
} from "./index";

/** A moment in UTC, written as "2026-12-20 10:00". */
const at = (moment: string) => new Date(`${moment.replace(" ", "T")}:00Z`);

const up: CheckOutcome = { status: "up", latencyMs: 40, message: "HTTP 200" };
const down: CheckOutcome = {
  status: "down",
  latencyMs: null,
  message: "Could not connect (ECONNREFUSED 10.0.0.7:443)",
};
const slow: CheckOutcome = { status: "up", latencyMs: 900, message: "HTTP 200" };

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

describe("the status page", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.monitors);
    await testDb.db.delete(schema.statusPage);
    await testDb.db.delete(schema.settings);
  });

  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    await testDb.destroy();
  });

  async function monitor(name: string, createdAt = "2026-12-20 09:00", slowThresholdMs?: number) {
    const result = await createMonitor(
      testDb.db,
      {
        url: `https://${name.toLowerCase().replaceAll(" ", "-")}.corp.example/health`,
        name,
        intervalSeconds: 30,
        retries: 0,
        slowThresholdMs,
      },
      { now: at(createdAt) },
    );
    if (!result.ok) throw new Error("Invalid monitor");
    return result.id;
  }

  /** One tick in which every monitor gets the answer its address is mapped to. */
  const tick = (moment: string, answers: Record<string, CheckOutcome>) =>
    runTick(testDb.db, {
      source: "worker",
      now: at(moment),
      wait: async () => {},
      runCheck: async (request) => {
        const { url } = request as HttpCheckRequest;
        const name = Object.keys(answers).find((key) => url.includes(`//${key.toLowerCase()}`));
        return name ? (answers[name] as CheckOutcome) : up;
      },
    });

  const publish = (monitorIds: string[], name = "Acme status") =>
    saveStatusPage(testDb.db, { enabled: true, name, monitorIds });

  describe("its settings", () => {
    it("starts off, unnamed, without a logo and listing nothing", async () => {
      await monitor("Shop");

      expect(await getStatusPageSettings(testDb.db)).toEqual({
        enabled: false,
        name: "",
        logoVersion: null,
        monitorIds: [],
        publicNames: {},
        namedAfterAddress: [],
      });
    });

    it("keeps whether it is on, its name and the monitors it lists", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      const api = await monitor("API", "2026-12-20 09:01");
      await monitor("Database", "2026-12-20 09:02");

      const result = await saveStatusPage(testDb.db, {
        enabled: true,
        name: "  Acme status  ",
        monitorIds: [api, shop, "not-a-monitor", "00000000-0000-0000-0000-000000000000"],
      });

      expect(result).toEqual({ ok: true });
      expect(await getStatusPageSettings(testDb.db)).toEqual({
        enabled: true,
        name: "Acme status",
        logoVersion: null,
        monitorIds: [shop, api],
        publicNames: {},
        namedAfterAddress: [],
      });
    });

    it("lists the monitors given and no others, each time it is saved", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      const api = await monitor("API", "2026-12-20 09:01");
      await publish([shop, api]);

      await publish([api]);
      expect((await getStatusPageSettings(testDb.db)).monitorIds).toEqual([api]);

      await saveStatusPage(testDb.db, { enabled: false, name: "Acme status", monitorIds: [] });
      expect(await getStatusPageSettings(testDb.db)).toMatchObject({
        enabled: false,
        monitorIds: [],
      });
    });

    it("refuses a name that is too long, and changes nothing", async () => {
      const shop = await monitor("Shop");
      await publish([shop]);

      const result = await saveStatusPage(testDb.db, {
        enabled: false,
        name: "x".repeat(61),
        monitorIds: [],
      });

      expect(result).toEqual({ ok: false, invalid: ["name"], monitorIds: [] });
      expect(await getStatusPageSettings(testDb.db)).toMatchObject({
        enabled: true,
        name: "Acme status",
        monitorIds: [shop],
      });
    });
  });

  describe("what it calls a monitor", () => {
    /** A monitor that was given no name, and so is named after where it points. */
    async function unnamed(input: Parameters<typeof createMonitor>[1]) {
      const result = await createMonitor(testDb.db, input, { now: at("2026-12-20 09:00") });
      if (!result.ok) throw new Error("Invalid monitor");
      return result.id;
    }
    const names = async () =>
      (await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") }))?.services.map(
        (service) => service.name,
      );

    it("is the monitor's own name, unless the page is given another for it", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      const api = await monitor("api-prod-eu-2", "2026-12-20 09:01");

      const result = await saveStatusPage(testDb.db, {
        enabled: true,
        name: "Acme status",
        monitorIds: [shop, api],
        publicNames: { [api]: "  API  ", [shop]: " " },
      });

      expect(result).toEqual({ ok: true });
      expect(await names()).toEqual(["Shop", "API"]);
      expect((await getStatusPageSettings(testDb.db)).publicNames).toEqual({ [api]: "API" });
    });

    it("tells which monitors are named after where they point", async () => {
      const named = await monitor("Shop");
      const web = await unnamed({ url: "https://shop.corp.example/health" });
      const port = await unnamed({ type: "tcp", host: "10.0.0.7", port: 5432 });
      const database = await unnamed({
        type: "postgres",
        connectionString: "postgres://shop:s3cret-word@db.corp.example:5432/shop",
      });
      const record = await unnamed({
        type: "dns",
        hostname: "corp.example",
        expectedValue: "192.0.2.1",
      });
      const job = await unnamed({ type: "heartbeat", name: "Backup" });

      const { namedAfterAddress } = await getStatusPageSettings(testDb.db);

      expect([...namedAfterAddress].sort()).toEqual([web, port, database, record].sort());
      expect(namedAfterAddress).not.toContain(named);
      expect(namedAfterAddress).not.toContain(job);
    });

    it("refuses to list a monitor named after where it points until it has a public name", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      const database = await unnamed({ type: "tcp", host: "db.corp.example", port: 5432 });

      const refused = await saveStatusPage(testDb.db, {
        enabled: true,
        name: "Acme status",
        monitorIds: [shop, database],
      });

      expect(refused).toEqual({ ok: false, invalid: [], monitorIds: [database] });
      // Nothing of it was saved: the page is still off.
      expect(await getStatusPageSettings(testDb.db)).toMatchObject({
        enabled: false,
        monitorIds: [],
      });

      const named = await saveStatusPage(testDb.db, {
        enabled: true,
        name: "Acme status",
        monitorIds: [shop, database],
        publicNames: { [database]: "Database" },
      });

      expect(named).toEqual({ ok: true });
      expect(await names()).toEqual(expect.arrayContaining(["Shop", "Database"]));
      const published = JSON.stringify(
        await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") }),
      );
      expect(published).not.toContain("corp.example");
    });

    it("lets a monitor named after where it points stay off the page without a public name", async () => {
      const shop = await monitor("Shop");
      await unnamed({ type: "tcp", host: "db.corp.example", port: 5432 });

      expect(await publish([shop])).toEqual({ ok: true });
    });

    it("refuses a public name that is too long", async () => {
      const shop = await monitor("Shop");

      const result = await saveStatusPage(testDb.db, {
        enabled: true,
        name: "Acme status",
        monitorIds: [],
        publicNames: { [shop]: "x".repeat(101) },
      });

      expect(result).toEqual({ ok: false, invalid: [], monitorIds: [shop] });
    });

    it("leaves a listed monitor out if it later loses the name it was listed under", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      const api = await monitor("API", "2026-12-20 09:01");
      await publish([shop, api]);

      // Saved again without a name, it goes back to being named after its address.
      await updateMonitor(testDb.db, api, { url: "https://api.corp.example/health" });

      expect(await names()).toEqual(["Shop"]);
      const published = JSON.stringify(
        await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") }),
      );
      expect(published).not.toContain("corp.example");
      expect((await getStatusPageSettings(testDb.db)).namedAfterAddress).toEqual([api]);
    });

    it("tells a name that reads as an address from one that does not", () => {
      const addresses = [
        "shop.example.com",
        "db.corp.example:5432",
        "localhost:3000",
        "10.0.0.7",
        "::1",
        "[2001:db8::1]:443",
        "https://shop.example.com/health",
        "redis://cache",
        "münchen.example",
      ];
      const names = [
        "Shop",
        "API v2",
        "Shop (EU)",
        "db-prod-eu-2",
        "Backup: nightly",
        "v1.2 API",
        "",
      ];
      for (const name of addresses) expect(looksLikeAddress(name), name).toBe(true);
      for (const name of names) expect(looksLikeAddress(name), name).toBe(false);
    });

    it("leaves out a monitor that kept the name of an address it no longer points to", async () => {
      const created = await createMonitor(
        testDb.db,
        { type: "tcp", host: "old-db.corp.example", port: 5432 },
        { now: at("2026-12-20 09:00") },
      );
      if (!created.ok) throw new Error("Invalid monitor");
      // The edit form sends the name back as it was: the address it used to have.
      await updateMonitor(testDb.db, created.id, {
        type: "tcp",
        host: "new-db.corp.example",
        port: 5432,
        name: "old-db.corp.example:5432",
      });

      const refused = await publish([created.id]);

      expect(refused).toEqual({ ok: false, invalid: [], monitorIds: [created.id] });
      expect((await getStatusPageSettings(testDb.db)).namedAfterAddress).toEqual([created.id]);
    });

    it("leaves out a database monitor named after its host when its settings cannot be read", async () => {
      const database = await unnamed({
        type: "postgres",
        connectionString: "postgres://shop:s3cret-word@db.corp.example:5432/shop",
      });
      await saveStatusPage(testDb.db, { enabled: true, name: "Acme status", monitorIds: [] });
      // Listed behind the back of the check that saving makes.
      await testDb.db
        .update(schema.monitors)
        .set({ onStatusPage: true })
        .where(eq(schema.monitors.id, database));
      vi.stubEnv("VIGIA_SECRET", "another-secret-of-at-least-32-characters");

      const status = await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") });

      expect(status?.services).toEqual([]);
      expect((await getStatusPageSettings(testDb.db)).namedAfterAddress).toEqual([database]);
    });

    it("takes a public name as it is, even one that reads as an address: the owner wrote it", async () => {
      const shop = await monitor("Shop");

      const result = await saveStatusPage(testDb.db, {
        enabled: true,
        name: "Acme status",
        monitorIds: [shop],
        publicNames: { [shop]: "shop.example.com" },
      });

      expect(result).toEqual({ ok: true });
      expect(await names()).toEqual(["shop.example.com"]);
    });

    it("does not list the outages of a monitor it leaves out", async () => {
      const api = await monitor("API");
      await publish([api]);
      await tick("2026-12-25 09:30", { API: down });
      await updateMonitor(testDb.db, api, { url: "https://api.corp.example/health" });

      const status = await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") });

      expect(status).toMatchObject({ services: [], incidents: [] });
    });
  });

  describe("its logo", () => {
    it("tells the kinds of image a logo can be by how the file starts", () => {
      expect(sniffLogoType(PNG)).toBe("image/png");
      expect(sniffLogoType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
      expect(sniffLogoType(new TextEncoder().encode("GIF89a..."))).toBe("image/gif");
      expect(sniffLogoType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
      expect(sniffLogoType(new TextEncoder().encode("RIFF\0\0\0\0WAVEfmt "))).toBeNull();
      expect(sniffLogoType(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
      expect(sniffLogoType(new TextEncoder().encode("<html>"))).toBeNull();
      expect(sniffLogoType(new Uint8Array())).toBeNull();
    });

    it("is kept, and handed back as the image it is", async () => {
      const result = await setStatusPageLogo(testDb.db, PNG, { now: at("2026-12-25 10:00") });

      expect(result).toEqual({ ok: true });
      const logo = await getStatusPageLogo(testDb.db);
      expect(logo?.type).toBe("image/png");
      expect([...(logo?.bytes ?? [])]).toEqual([...PNG]);
      expect((await getStatusPageSettings(testDb.db)).logoVersion).toBe(logo?.version);
    });

    it("gets a new version each time it changes, and none once it is removed", async () => {
      await setStatusPageLogo(testDb.db, PNG, { now: at("2026-12-25 10:00") });
      const first = (await getStatusPageSettings(testDb.db)).logoVersion;

      await setStatusPageLogo(testDb.db, PNG, { now: at("2026-12-25 10:05") });
      const second = (await getStatusPageSettings(testDb.db)).logoVersion;
      await setStatusPageLogo(testDb.db, null, { now: at("2026-12-25 10:10") });

      expect(second).not.toBe(first);
      expect((await getStatusPageSettings(testDb.db)).logoVersion).toBeNull();
      expect(await getStatusPageLogo(testDb.db)).toBeNull();
    });

    it("refuses what is not an image, and what is too large, keeping the one there was", async () => {
      await setStatusPageLogo(testDb.db, PNG);
      const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const huge = new Uint8Array(256 * 1024 + 1);
      huge.set(PNG);

      expect(await setStatusPageLogo(testDb.db, svg)).toEqual({ ok: false, reason: "notAnImage" });
      expect(await setStatusPageLogo(testDb.db, huge)).toEqual({ ok: false, reason: "tooLarge" });
      expect([...((await getStatusPageLogo(testDb.db))?.bytes ?? [])]).toEqual([...PNG]);
    });

    it("is not public while the page is off", async () => {
      await setStatusPageLogo(testDb.db, PNG);

      expect(await getStatusPageLogo(testDb.db, { publicOnly: true })).toBeNull();
      await publish([]);
      expect(await getStatusPageLogo(testDb.db, { publicOnly: true })).not.toBeNull();
    });

    it("survives saving the rest of the settings", async () => {
      await setStatusPageLogo(testDb.db, PNG);

      await publish([], "Another name");

      expect(await getStatusPageLogo(testDb.db)).not.toBeNull();
      expect(await getStatusPageSettings(testDb.db)).toMatchObject({ name: "Another name" });
    });
  });

  describe("what the public sees", () => {
    it("is nothing while the page is off", async () => {
      const shop = await monitor("Shop");
      await saveStatusPage(testDb.db, { enabled: false, name: "Acme status", monitorIds: [shop] });

      expect(await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") })).toBeNull();
    });

    it("is the page's name and the monitors chosen, in the order they were added", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      await monitor("Internal tools", "2026-12-20 09:01");
      const api = await monitor("API", "2026-12-20 09:02");
      await publish([api, shop]);

      const status = await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") });

      expect(status).toMatchObject({ name: "Acme status", logoVersion: null, incidents: [] });
      expect(status?.services.map((service) => service.name)).toEqual(["Shop", "API"]);
    });

    it("says how each service is doing now", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      const api = await monitor("API", "2026-12-20 09:01", 500);
      const blog = await monitor("Blog", "2026-12-20 09:02");
      const mail = await monitor("Mail", "2026-12-20 09:03");
      await tick("2026-12-25 09:30", { Blog: down, API: slow });
      await pauseMonitor(testDb.db, mail, { now: at("2026-12-25 09:40") });
      // Added after the last tick: not checked yet.
      const docs = await monitor("Docs", "2026-12-25 09:59");
      await publish([shop, api, blog, mail, docs]);

      const status = await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") });

      expect(
        Object.fromEntries(status?.services.map((service) => [service.name, service.status]) ?? []),
      ).toEqual({ Shop: "up", API: "degraded", Blog: "down", Mail: "paused", Docs: "pending" });
    });

    it("has a bar for each of the last 90 days, the last one today, with what the checks added up to", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      await publish([shop]);
      // Two days ago: four checks, one of them failed. Yesterday: nothing ran.
      await tick("2026-12-23 10:00", {});
      await tick("2026-12-23 10:01", { Shop: down });
      await tick("2026-12-23 10:02", {});
      await tick("2026-12-23 10:03", {});
      // Today: the first tick of the day also adds up the days before.
      await tick("2026-12-25 09:00", {});
      await tick("2026-12-25 09:01", {});

      const status = await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") });
      const [service] = status?.services ?? [];

      expect(service?.days).toHaveLength(90);
      expect(service?.days[0]).toEqual({ day: "2026-09-27", checks: 0, failures: 0 });
      expect(service?.days.slice(-3)).toEqual([
        { day: "2026-12-23", checks: 4, failures: 1 },
        { day: "2026-12-24", checks: 0, failures: 0 },
        { day: "2026-12-25", checks: 2, failures: 0 },
      ]);
      expect(service?.availability).toBeCloseTo(5 / 6);
    });

    it("has no availability to give for a service with no checks", async () => {
      const shop = await monitor("Shop");
      await publish([shop]);

      const status = await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") });

      expect(status?.services[0]?.availability).toBeNull();
      expect(status?.services[0]?.days.every((day) => day.checks === 0)).toBe(true);
    });

    it("lists the outages of the services shown, newest first, and not those of the others", async () => {
      const shop = await monitor("Shop", "2026-12-20 09:00");
      const api = await monitor("API", "2026-12-20 09:01");
      await monitor("Internal tools", "2026-12-20 09:02");
      await publish([shop, api]);
      await tick("2026-12-24 10:00", { Shop: down, Internal: down });
      await tick("2026-12-24 10:12", {});
      await tick("2026-12-25 09:30", { API: down });

      const status = await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") });

      expect(status?.incidents).toEqual([
        {
          service: "API",
          startedAt: at("2026-12-25 09:30"),
          resolvedAt: null,
          durationSeconds: null,
        },
        {
          service: "Shop",
          startedAt: at("2026-12-24 10:00"),
          resolvedAt: at("2026-12-24 10:12"),
          durationSeconds: 720,
        },
      ]);
    });

    it("leaves out outages older than the 90 days it shows", async () => {
      const shop = await monitor("Shop", "2026-06-01 09:00");
      await publish([shop]);
      await tick("2026-06-01 10:00", { Shop: down });
      await tick("2026-06-01 10:05", {});

      const status = await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") });

      expect(status?.incidents).toEqual([]);
    });

    it("says nothing of where a monitor points or of what its checks said", async () => {
      const shop = await monitor("Shop");
      await publish([shop]);
      await tick("2026-12-25 09:30", { Shop: down });

      const published = JSON.stringify(
        await getPublicStatus(testDb.db, { now: at("2026-12-25 10:00") }),
      );

      for (const secret of ["corp.example", "ECONNREFUSED", "10.0.0.7", "https://"]) {
        expect(published, secret).not.toContain(secret);
      }
    });
  });
});
