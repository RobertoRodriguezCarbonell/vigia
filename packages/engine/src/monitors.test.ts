import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMonitor, listMonitors } from "./index";

describe("creating monitors", () => {
  let testDb: TestDatabase;
  const now = new Date("2026-12-25T10:00:00Z");

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.monitors);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  it("creates an HTTP monitor that shows up as pending until its first check", async () => {
    const result = await createMonitor(
      testDb.db,
      { url: "https://example.com/health", intervalSeconds: 120, timeoutSeconds: 5 },
      { now },
    );

    expect(result.ok).toBe(true);
    expect(await listMonitors(testDb.db)).toEqual([
      expect.objectContaining({
        url: "https://example.com/health",
        intervalSeconds: 120,
        timeoutSeconds: 5,
        status: "pending",
        lastCheckedAt: null,
      }),
    ]);
  });

  it("fills in sensible defaults when only the URL is given", async () => {
    await createMonitor(testDb.db, { url: "https://example.com" }, { now });

    expect(await listMonitors(testDb.db)).toEqual([
      expect.objectContaining({
        name: "example.com",
        intervalSeconds: 60,
        timeoutSeconds: 10,
        acceptedStatusCodes: "200-299",
        expectedText: null,
        retries: 2,
        slowThresholdMs: null,
        certExpiryDays: 14,
      }),
    ]);
  });

  it("keeps the retries and thresholds the user chose", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://example.com", retries: 0, slowThresholdMs: 1500, certExpiryDays: 30 },
      { now },
    );

    expect(await listMonitors(testDb.db)).toEqual([
      expect.objectContaining({ retries: 0, slowThresholdMs: 1500, certExpiryDays: 30 }),
    ]);
  });

  it("refuses retries and thresholds outside their limits", async () => {
    const tooMuch = { retries: 6, slowThresholdMs: 60_001, certExpiryDays: 366 };
    const tooLittle = { retries: -1, slowThresholdMs: 0, certExpiryDays: -1 };
    const notWhole = { retries: 1.5, slowThresholdMs: Number.NaN, certExpiryDays: 0.5 };

    for (const input of [tooMuch, tooLittle, notWhole]) {
      const result = await createMonitor(
        testDb.db,
        { url: "https://example.com", ...input },
        { now },
      );
      expect(result, JSON.stringify(input)).toEqual({
        ok: false,
        invalid: ["retries", "slowThresholdMs", "certExpiryDays"],
      });
    }
  });

  it("accepts retries and thresholds at their limits", async () => {
    for (const input of [
      { retries: 5, slowThresholdMs: 60_000, certExpiryDays: 365 },
      { retries: 0, slowThresholdMs: 1, certExpiryDays: 0 },
    ]) {
      const result = await createMonitor(
        testDb.db,
        { url: "https://example.com", ...input },
        { now },
      );
      expect(result.ok, JSON.stringify(input)).toBe(true);
    }
  });

  it("keeps the name and expected text the user typed", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://example.com", name: "  Shop  ", expectedText: "Add to cart" },
      { now },
    );

    expect(await listMonitors(testDb.db)).toEqual([
      expect.objectContaining({ name: "Shop", expectedText: "Add to cart" }),
    ]);
  });

  it("refuses an interval under 30 seconds", async () => {
    const result = await createMonitor(
      testDb.db,
      { url: "https://example.com", intervalSeconds: 29 },
      { now },
    );

    expect(result).toEqual({ ok: false, invalid: ["intervalSeconds"] });
    expect(await listMonitors(testDb.db)).toEqual([]);
  });

  it("accepts an interval of exactly 30 seconds", async () => {
    const result = await createMonitor(
      testDb.db,
      { url: "https://example.com", intervalSeconds: 30 },
      { now },
    );

    expect(result.ok).toBe(true);
  });

  it("refuses URLs that are not http or https", async () => {
    for (const url of ["", "example.com", "ftp://example.com", "javascript:alert(1)"]) {
      const result = await createMonitor(testDb.db, { url }, { now });
      expect(result, url).toEqual({ ok: false, invalid: ["url"] });
    }
  });

  it("reports every invalid field at once", async () => {
    const result = await createMonitor(
      testDb.db,
      {
        url: "nope",
        intervalSeconds: Number.NaN,
        timeoutSeconds: 0,
        acceptedStatusCodes: "two hundred",
      },
      { now },
    );

    expect(result).toEqual({
      ok: false,
      invalid: ["url", "intervalSeconds", "timeoutSeconds", "acceptedStatusCodes"],
    });
  });

  it("lists monitors oldest first", async () => {
    await createMonitor(testDb.db, { url: "https://first.example" }, { now });
    await createMonitor(
      testDb.db,
      { url: "https://second.example" },
      { now: new Date(now.getTime() + 1000) },
    );

    const names = (await listMonitors(testDb.db)).map((monitor) => monitor.name);

    expect(names).toEqual(["first.example", "second.example"]);
  });
});
