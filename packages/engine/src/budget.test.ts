import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CheckOutcome,
  type CheckRequest,
  createMonitor,
  type HttpCheckRequest,
  listChecks,
  listIncidents,
  listMonitors,
  runTick,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

const up: CheckOutcome = { status: "up", latencyMs: 42, message: "HTTP 200" };
const down: CheckOutcome = { status: "down", latencyMs: null, message: "Timed out" };

/** A clock the test moves by hand, and a network whose every answer takes a fixed time on it. */
function slowNetwork(outcome: CheckOutcome, secondsPerCheck: number) {
  let elapsedMs = 0;
  const urls: string[] = [];
  return {
    urls,
    elapsedMs: () => elapsedMs,
    runCheck: async (request: CheckRequest) => {
      urls.push((request as HttpCheckRequest).url);
      elapsedMs += secondsPerCheck * 1000;
      return outcome;
    },
    wait: async (ms: number) => {
      elapsedMs += ms;
    },
  };
}

describe("a tick with a time budget", () => {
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

  async function monitorNamed(name: string) {
    const monitor = (await listMonitors(testDb.db)).find((each) => each.name === name);
    if (!monitor) throw new Error(`No monitor named ${name}`);
    return monitor;
  }

  it("leaves for the next tick a monitor whose timeout does not fit in the budget", async () => {
    const now = at("10:00:00");
    await createMonitor(
      testDb.db,
      { name: "quick", url: "https://quick.example", timeoutSeconds: 10 },
      { now },
    );
    await createMonitor(
      testDb.db,
      { name: "patient", url: "https://patient.example", timeoutSeconds: 60 },
      { now },
    );
    const network = slowNetwork(up, 1);

    const summary = await runTick(testDb.db, {
      source: "external",
      now,
      budgetMs: 30_000,
      ...network,
    });

    expect(summary).toEqual({ checked: 1, postponed: 0 });
    expect(network.urls).toEqual(["https://quick.example/"]);
    expect((await monitorNamed("patient")).status).toBe("pending");
  });

  it("checks the monitor that was left out as soon as a tick has room for it", async () => {
    const now = at("10:00:00");
    await createMonitor(
      testDb.db,
      { name: "patient", url: "https://patient.example", timeoutSeconds: 60 },
      { now },
    );
    await runTick(testDb.db, { source: "external", now, budgetMs: 30_000, ...slowNetwork(up, 1) });

    await runTick(testDb.db, {
      source: "external",
      now: at("10:00:01"),
      budgetMs: 240_000,
      ...slowNetwork(up, 1),
    });

    expect((await monitorNamed("patient")).status).toBe("up");
  });

  it("does not call a monitor down when there is no time left to retry it", async () => {
    const now = at("10:00:00");
    await createMonitor(
      testDb.db,
      { name: "flaky", url: "https://flaky.example", timeoutSeconds: 10, retries: 2 },
      { now },
    );
    const network = slowNetwork(down, 10);

    // The first attempt uses 10 s; a retry needs 3 s of waiting and up to 10 s more.
    const summary = await runTick(testDb.db, {
      source: "external",
      now,
      budgetMs: 20_000,
      ...network,
    });

    expect(summary).toEqual({ checked: 0, postponed: 1 });
    const monitor = await monitorNamed("flaky");
    expect(monitor.status).toBe("pending");
    expect(await listChecks(testDb.db, monitor.id)).toEqual([]);
    expect(await listIncidents(testDb.db, monitor.id)).toEqual([]);
  });

  it("checks a postponed monitor again on the very next tick, without waiting for its interval", async () => {
    const now = at("10:00:00");
    await createMonitor(
      testDb.db,
      { name: "flaky", url: "https://flaky.example", timeoutSeconds: 10, retries: 2 },
      { now },
    );
    await runTick(testDb.db, {
      source: "external",
      now,
      budgetMs: 20_000,
      ...slowNetwork(down, 10),
    });

    await runTick(testDb.db, {
      source: "external",
      now: at("10:00:05"),
      budgetMs: 240_000,
      ...slowNetwork(down, 10),
    });

    expect((await monitorNamed("flaky")).status).toBe("down");
  });

  it("retries as usual while the budget allows it", async () => {
    const now = at("10:00:00");
    await createMonitor(
      testDb.db,
      { name: "broken", url: "https://broken.example", timeoutSeconds: 10, retries: 2 },
      { now },
    );
    const network = slowNetwork(down, 10);

    const summary = await runTick(testDb.db, {
      source: "external",
      now,
      budgetMs: 240_000,
      ...network,
    });

    expect(summary).toEqual({ checked: 1, postponed: 0 });
    expect(network.urls).toHaveLength(3);
    expect((await monitorNamed("broken")).status).toBe("down");
  });
});
