import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runDnsCheck } from "./dns";
import {
  type CheckOutcome,
  type CheckRequest,
  createMonitor,
  getMonitor,
  listChecks,
  listIncidents,
  listMonitors,
  runTick,
  testMonitor,
  updateMonitor,
} from "./index";
import { startTestDnsServer } from "./testing-dns";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

describe("DNS monitors", () => {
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

  async function create(input: { [field: string]: unknown } = {}) {
    const result = await createMonitor(
      testDb.db,
      { type: "dns", hostname: "example.com", expectedValue: "192.0.2.10", ...input },
      { now: at("10:00:00") },
    );
    if (!result.ok) throw new Error(`Invalid monitor: ${result.invalid.join(", ")}`);
    return result.id;
  }

  describe("creating one", () => {
    it("needs a name and a value, asks for the A record, and is named after the name", async () => {
      await create();

      expect(await listMonitors(testDb.db)).toEqual([
        {
          id: expect.any(String),
          type: "dns",
          name: "example.com",
          address: "dns:example.com?type=A",
          hostname: "example.com",
          recordType: "A",
          expectedValue: "192.0.2.10",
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

    it("writes the name and the value one way, however they were typed", async () => {
      const id = await create({
        hostname: " Example.COM. ",
        recordType: "MX",
        expectedValue: "010 Mail.Example.com.",
        name: "Mail",
      });

      expect(await getMonitor(testDb.db, id)).toMatchObject({
        name: "Mail",
        address: "dns:example.com?type=MX",
        hostname: "example.com",
        recordType: "MX",
        expectedValue: "10 mail.example.com",
      });
    });

    it("refuses a name that is not one, a type it does not know and a value that does not fit the type", async () => {
      const attempts = [
        [{ hostname: "192.0.2.1" }, ["hostname"]],
        [{ hostname: "https://example.com" }, ["hostname"]],
        [{ recordType: "SOA" }, ["recordType"]],
        [{ recordType: "a" }, ["recordType"]],
        [{ expectedValue: "" }, ["expectedValue"]],
        [{ expectedValue: "mail.example.com" }, ["expectedValue"]],
        [{ recordType: "AAAA", expectedValue: "192.0.2.10" }, ["expectedValue"]],
        [
          { hostname: "", expectedValue: "nope", retries: 9 },
          ["hostname", "expectedValue", "retries"],
        ],
      ] as const;
      for (const [input, invalid] of attempts) {
        const result = await createMonitor(testDb.db, {
          type: "dns",
          hostname: "example.com",
          expectedValue: "192.0.2.10",
          ...input,
        });
        expect(result, JSON.stringify(input)).toEqual({ ok: false, invalid });
      }
      expect(await listMonitors(testDb.db)).toEqual([]);
    });
  });

  it("can be pointed at another record", async () => {
    const id = await create();

    const result = await updateMonitor(testDb.db, id, {
      type: "dns",
      hostname: "example.org",
      recordType: "CNAME",
      expectedValue: "example.com",
    });

    expect(result).toEqual({ ok: true });
    expect(await getMonitor(testDb.db, id)).toMatchObject({
      address: "dns:example.org?type=CNAME",
      expectedValue: "example.com",
    });
  });

  it("is checked with its question, its expected value and the monitor's timeout", async () => {
    await create({ recordType: "TXT", expectedValue: "v=spf1 -all", timeoutSeconds: 4 });
    const requests: CheckRequest[] = [];

    await runTick(testDb.db, {
      source: "worker",
      now: at("10:00:05"),
      runCheck: async (request) => {
        requests.push(request);
        return { status: "up", latencyMs: 12, message: "TXT record is v=spf1 -all" };
      },
    });

    expect(requests).toEqual([
      {
        type: "dns",
        hostname: "example.com",
        recordType: "TXT",
        expectedValue: "v=spf1 -all",
        timeoutMs: 4000,
      },
    ]);
  });

  it("goes down after its retries, opens an incident and recovers, like any monitor", async () => {
    const id = await create({ intervalSeconds: 30, retries: 1 });
    const wrong: CheckOutcome = {
      status: "down",
      latencyMs: 9,
      message: "A record is 192.0.2.99, not 192.0.2.10",
    };
    const right: CheckOutcome = { status: "up", latencyMs: 8, message: "A record is 192.0.2.10" };
    const waits: number[] = [];
    const tick = (time: string, outcome: CheckOutcome) =>
      runTick(testDb.db, {
        source: "worker",
        now: at(time),
        runCheck: async () => outcome,
        wait: async (ms) => {
          waits.push(ms);
        },
      });

    await tick("10:00:05", right);
    await tick("10:00:35", wrong);
    expect(waits).toEqual([3000]);
    expect(await getMonitor(testDb.db, id)).toMatchObject({
      status: "down",
      lastMessage: "A record is 192.0.2.99, not 192.0.2.10",
    });
    expect(await listIncidents(testDb.db, id)).toMatchObject([{ resolvedAt: null }]);

    await tick("10:01:05", right);
    expect(await getMonitor(testDb.db, id)).toMatchObject({ status: "up" });
    expect(await listIncidents(testDb.db, id)).toMatchObject([{ durationSeconds: 30 }]);
    expect((await listChecks(testDb.db, id)).map((check) => check.status)).toEqual([
      "up",
      "down",
      "up",
    ]);
  });

  it("saves what a record said even when it holds what cannot be stored", async () => {
    const zone = await startTestDnsServer({
      "example.com": { TXT: ["null\u0000 and escape\u001b inside"] },
    });
    const id = await create({ recordType: "TXT", expectedValue: "v=spf1 -all", retries: 0 });

    try {
      await runTick(testDb.db, {
        source: "worker",
        now: at("10:00:05"),
        runCheck: (request) =>
          runDnsCheck(request as Parameters<typeof runDnsCheck>[0], [zone.address]),
      });
    } finally {
      await zone.close();
    }

    expect(await getMonitor(testDb.db, id)).toMatchObject({
      status: "down",
      lastMessage: "TXT record is null\ufffd and escape\ufffd inside, not v=spf1 -all",
    });
    expect(await listIncidents(testDb.db, id)).toHaveLength(1);
  });

  it("can be tried out before it is saved", async () => {
    const result = await testMonitor(
      { type: "dns", hostname: "example.com", expectedValue: "192.0.2.10" },
      { runCheck: async () => ({ status: "up", latencyMs: 7, message: "A record is 192.0.2.10" }) },
    );

    expect(result).toEqual({
      ok: true,
      check: { status: "up", latencyMs: 7, message: "A record is 192.0.2.10" },
    });
    expect(
      await testMonitor({ type: "dns", hostname: "example.com", expectedValue: "nope" }),
    ).toEqual({ ok: false, invalid: ["expectedValue"] });
  });
});
