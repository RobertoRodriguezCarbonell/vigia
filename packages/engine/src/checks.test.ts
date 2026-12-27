import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CheckOutcome,
  type CheckRequest,
  createMonitor,
  type HttpCheckRequest,
  listChecks,
  listMonitors,
  runTick,
  updateMonitor,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

/** A fake network: answers every check with a scripted outcome and remembers what it was asked. */
function fakeNetwork(answer: (request: CheckRequest) => CheckOutcome | Promise<CheckOutcome>) {
  const requests: CheckRequest[] = [];
  return {
    requests,
    runCheck: async (request: CheckRequest) => {
      requests.push(request);
      return answer(request);
    },
  };
}

const up: CheckOutcome = { status: "up", latencyMs: 42, message: "HTTP 200" };
const down: CheckOutcome = { status: "down", latencyMs: 180, message: "HTTP 503" };

describe("checking monitors on a tick", () => {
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

  async function onlyMonitor() {
    const monitors = await listMonitors(testDb.db);
    expect(monitors).toHaveLength(1);
    return monitors[0] as (typeof monitors)[number];
  }

  it("checks a new monitor on the next tick and stores status, latency and message", async () => {
    await createMonitor(testDb.db, { url: "https://example.com" }, { now: at("10:00:00") });
    const network = fakeNetwork(() => up);

    await runTick(testDb.db, {
      source: "worker",
      now: at("10:00:05"),
      runCheck: network.runCheck,
    });

    const monitor = await onlyMonitor();
    expect(monitor).toMatchObject({
      status: "up",
      lastCheckedAt: at("10:00:05"),
      lastLatencyMs: 42,
      lastMessage: "HTTP 200",
    });
    expect(await listChecks(testDb.db, monitor.id)).toEqual([
      { status: "up", latencyMs: 42, message: "HTTP 200", checkedAt: at("10:00:05") },
    ]);
  });

  it("hands the monitor's settings to the check", async () => {
    await createMonitor(
      testDb.db,
      {
        url: "https://example.com/health",
        timeoutSeconds: 7,
        acceptedStatusCodes: "200, 204",
        expectedText: "ok",
      },
      { now: at("10:00:00") },
    );
    const network = fakeNetwork(() => up);

    await runTick(testDb.db, { source: "worker", now: at("10:00:00"), runCheck: network.runCheck });

    expect(network.requests).toEqual([
      {
        type: "http",
        url: "https://example.com/health",
        timeoutMs: 7000,
        acceptedStatusCodes: "200, 204",
        expectedText: "ok",
        allowPrivate: false,
        basicAuth: null,
      },
    ]);
  });

  describe("whether a monitor's checks may reach a private network", () => {
    /** What the check of a monitor saved with these settings is allowed. */
    async function allowed(input: { url: string; allowPrivate?: boolean }) {
      await testDb.db.delete(schema.monitors);
      await createMonitor(testDb.db, input, { now: at("10:00:00") });
      const network = fakeNetwork(() => up);
      await runTick(testDb.db, {
        source: "worker",
        now: at("10:00:05"),
        runCheck: network.runCheck,
      });
      return (network.requests[0] as HttpCheckRequest).allowPrivate;
    }
    /** Whether the monitor is saved as one its owner said is inside a private network. */
    const saidSo = async () => {
      const [monitor] = await listMonitors(testDb.db);
      return monitor?.type === "http" && monitor.allowPrivate;
    };

    it("is no for an address out on the internet, unless the monitor says it is inside", async () => {
      expect(await allowed({ url: "https://example.com" })).toBe(false);
      expect(await allowed({ url: "https://intranet.corp.example" })).toBe(false);
      expect(await allowed({ url: "https://intranet.corp.example", allowPrivate: true })).toBe(
        true,
      );
    });

    it("is yes for an address that says by itself that it is inside", async () => {
      const inside = [
        "http://localhost:3000",
        "http://app.localhost",
        "http://127.0.0.1:8080",
        "http://10.0.0.5",
        "http://192.168.1.20/health",
        "http://[::1]:8080",
        "http://[fd12:3456::1]",
      ];
      for (const url of inside) expect(await allowed({ url }), url).toBe(true);
      // Even if the form sent the box unticked: typing the address is saying so.
      expect(await allowed({ url: "http://10.0.0.5", allowPrivate: false })).toBe(true);
    });

    it("keeps what the address says apart from what the owner said", async () => {
      await allowed({ url: "http://localhost:3000" });
      expect(await saidSo()).toBe(false);

      await allowed({ url: "https://intranet.corp.example", allowPrivate: true });
      expect(await saidSo()).toBe(true);
    });

    it("stops being yes when a monitor of this machine is pointed at the internet", async () => {
      const created = await createMonitor(testDb.db, { url: "http://localhost:3000" });
      if (!created.ok) throw new Error("Invalid monitor");
      await testDb.db.delete(schema.checkResults);
      // The edit form sends back what the monitor has: no box ticked, since nobody ticked it.
      const [saved] = await listMonitors(testDb.db);
      await updateMonitor(
        testDb.db,
        created.id,
        {
          url: "https://example.com",
          allowPrivate: saved?.type === "http" && saved.allowPrivate,
        },
        { now: at("10:01:00") },
      );
      const network = fakeNetwork(() => up);

      await runTick(testDb.db, {
        source: "worker",
        now: at("10:01:05"),
        runCheck: network.runCheck,
      });

      const request = (network.requests as HttpCheckRequest[]).find((each) =>
        each.url.includes("example.com"),
      );
      expect(request?.allowPrivate).toBe(false);
    });

    it("is not said by an address that only looks like one, or that no check may reach", async () => {
      for (const url of [
        "http://10.0.0.5.example.com",
        "http://169.254.169.254",
        "http://8.8.8.8",
      ]) {
        expect(await allowed({ url }), url).toBe(false);
      }
    });

    it("goes by the address alone for a monitor saved before there was a setting", async () => {
      const legacy = async (url: string) => {
        await testDb.db.delete(schema.monitors);
        await testDb.db.insert(schema.monitors).values({
          name: "Old",
          type: "http",
          config: { url, acceptedStatusCodes: "200-299", expectedText: null },
          intervalSeconds: 60,
          timeoutSeconds: 10,
          nextCheckAt: at("10:00:00"),
          createdAt: at("10:00:00"),
        });
        const network = fakeNetwork(() => up);
        await runTick(testDb.db, {
          source: "worker",
          now: at("10:00:05"),
          runCheck: network.runCheck,
        });
        return (network.requests[0] as HttpCheckRequest).allowPrivate;
      };

      expect(await legacy("http://localhost:3000/")).toBe(true);
      expect(await legacy("https://example.com/")).toBe(false);
    });
  });

  it("shows the monitor as down when its check fails", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://example.com", retries: 0 },
      { now: at("10:00:00") },
    );

    await runTick(testDb.db, {
      source: "worker",
      now: at("10:00:00"),
      runCheck: fakeNetwork(() => down).runCheck,
    });

    expect(await onlyMonitor()).toMatchObject({
      status: "down",
      lastLatencyMs: 180,
      lastMessage: "HTTP 503",
    });
  });

  it("does not check a monitor again until its interval has passed", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://example.com", intervalSeconds: 60 },
      { now: at("10:00:00") },
    );
    const network = fakeNetwork(() => up);
    const tick = (time: string) =>
      runTick(testDb.db, { source: "worker", now: at(time), runCheck: network.runCheck });

    await tick("10:00:00");
    await tick("10:00:05");
    await tick("10:00:59");
    expect(network.requests).toHaveLength(1);

    await tick("10:01:00");
    expect(network.requests).toHaveLength(2);
  });

  it("follows the monitor from up to down and back as results change", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://example.com", intervalSeconds: 30, retries: 0 },
      { now: at("10:00:00") },
    );
    const outcomes = [up, down, up];
    const network = fakeNetwork(() => outcomes.shift() as CheckOutcome);
    const seen: string[] = [];

    for (const time of ["10:00:00", "10:00:30", "10:01:00"]) {
      await runTick(testDb.db, { source: "worker", now: at(time), runCheck: network.runCheck });
      seen.push((await onlyMonitor()).status);
    }

    expect(seen).toEqual(["up", "down", "up"]);
    const monitor = await onlyMonitor();
    expect((await listChecks(testDb.db, monitor.id)).map((check) => check.status)).toEqual([
      "up",
      "down",
      "up",
    ]);
  });

  it("counts a check that blows up as down, and still checks the other monitors", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://broken.example", retries: 0 },
      { now: at("10:00:00") },
    );
    await createMonitor(testDb.db, { url: "https://fine.example" }, { now: at("10:00:01") });
    const network = fakeNetwork((request) => {
      if ((request as HttpCheckRequest).url.includes("broken")) throw new Error("socket exploded");
      return up;
    });

    await runTick(testDb.db, { source: "worker", now: at("10:00:05"), runCheck: network.runCheck });

    expect(await listMonitors(testDb.db)).toEqual([
      expect.objectContaining({
        name: "broken.example",
        status: "down",
        lastLatencyMs: null,
        lastMessage: "socket exploded",
      }),
      expect.objectContaining({ name: "fine.example", status: "up" }),
    ]);
  });

  it("never runs the same check twice when two ticks overlap", async () => {
    const urls = Array.from({ length: 8 }, (_, index) => `https://site-${index}.example/`);
    for (const url of urls) {
      await createMonitor(testDb.db, { url }, { now: at("10:00:00") });
    }
    // Slow answers keep the first tick busy while the second one looks for work.
    const network = fakeNetwork(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return up;
    });
    const tick = () =>
      runTick(testDb.db, { source: "worker", now: at("10:00:05"), runCheck: network.runCheck });

    await Promise.all([tick(), tick(), tick()]);

    expect(network.requests.map((request) => (request as HttpCheckRequest).url).sort()).toEqual(
      urls,
    );
  });

  it("reports how many checks the tick ran", async () => {
    await createMonitor(testDb.db, { url: "https://one.example" }, { now: at("10:00:00") });
    await createMonitor(testDb.db, { url: "https://two.example" }, { now: at("10:00:00") });
    const network = fakeNetwork(() => up);
    const tick = () =>
      runTick(testDb.db, { source: "worker", now: at("10:00:05"), runCheck: network.runCheck });

    expect(await tick()).toEqual({ checked: 2, postponed: 0 });
    expect(await tick()).toEqual({ checked: 0, postponed: 0 });
  });

  it("stores a message without the control characters the other side put in it", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://example.com", retries: 0 },
      { now: at("10:00:00") },
    );
    const network = fakeNetwork(() => ({
      status: "down",
      latencyMs: 12,
      message: "TXT record is evil\u0000text\u001b[31m\r\nsecond line, not v=spf1 -all",
    }));

    await runTick(testDb.db, { source: "worker", now: at("10:00:05"), runCheck: network.runCheck });

    const [monitor] = await listMonitors(testDb.db);
    expect(monitor).toMatchObject({
      status: "down",
      lastMessage: "TXT record is evil\ufffdtext\ufffd[31m\ufffd\ufffdsecond line, not v=spf1 -all",
    });
  });

  it("cuts a message that goes on and on", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://example.com", retries: 0 },
      { now: at("10:00:00") },
    );
    const network = fakeNetwork(() => ({
      status: "down",
      latencyMs: 1,
      message: "x".repeat(5000),
    }));

    await runTick(testDb.db, { source: "worker", now: at("10:00:05"), runCheck: network.runCheck });

    const [monitor] = await listMonitors(testDb.db);
    expect(monitor?.lastMessage).toHaveLength(501);
  });

  it("keeps going when one result cannot be saved", async () => {
    await createMonitor(
      testDb.db,
      { url: "https://broken.example", retries: 0 },
      { now: at("10:00:00") },
    );
    await createMonitor(testDb.db, { url: "https://fine.example" }, { now: at("10:00:01") });
    const network = fakeNetwork((request) =>
      // A time no column can hold.
      (request as HttpCheckRequest).url.includes("broken")
        ? { status: "up", latencyMs: Number.MAX_SAFE_INTEGER, message: "HTTP 200" }
        : up,
    );
    const complaints: unknown[] = [];
    const logged = console.error;
    console.error = (...args: unknown[]) => complaints.push(args[0]);

    let summary: Awaited<ReturnType<typeof runTick>>;
    try {
      summary = await runTick(testDb.db, {
        source: "worker",
        now: at("10:00:05"),
        runCheck: network.runCheck,
      });
    } finally {
      console.error = logged;
    }

    expect(summary).toEqual({ checked: 1, postponed: 0 });
    const monitors = await listMonitors(testDb.db);
    expect(monitors.map((monitor) => monitor.status)).toEqual(["pending", "up"]);
    expect(complaints).toHaveLength(1);
  });
});
