import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { createChannel, listDeliveries } from "@vigia/notify";
import { type FakeReceiver, startFakeReceiver } from "@vigia/notify/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CheckOutcome,
  createMonitor,
  type HttpMonitorInput,
  pauseMonitor,
  resumeMonitor,
  runTick,
} from "./index";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

const up: CheckOutcome = { status: "up", latencyMs: 42, message: "HTTP 200" };
const slow: CheckOutcome = { status: "up", latencyMs: 900, message: "HTTP 200" };
const down: CheckOutcome = { status: "down", latencyMs: 180, message: "HTTP 503" };

describe("notifications on state changes", () => {
  let testDb: TestDatabase;
  let receiver: FakeReceiver;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    receiver = await startFakeReceiver();
  });

  beforeEach(async () => {
    receiver.reset();
    await testDb.db.delete(schema.notificationChannels);
    await testDb.db.delete(schema.monitors);
  });

  afterAll(async () => {
    await receiver.close();
    await testDb.destroy();
  });

  async function webhook(): Promise<string> {
    const result = await createChannel(testDb.db, {
      type: "webhook",
      config: { url: receiver.url },
    });
    if (!result.ok) throw new Error(`Invalid channel: ${result.invalid.join(", ")}`);
    return result.id;
  }

  /**
   * One monitor checked every 30 s, with no retries and a webhook attached,
   * against a scripted network: each tick's check takes the next answer.
   */
  async function watch(answers: CheckOutcome[], input: Partial<HttpMonitorInput> = {}) {
    const created = await createMonitor(
      testDb.db,
      {
        url: "https://example.com",
        intervalSeconds: 30,
        retries: 0,
        slowThresholdMs: 500,
        channelIds: [await webhook()],
        ...input,
      },
      { now: at("10:00:00") },
    );
    if (!created.ok) throw new Error(`Invalid monitor: ${created.invalid.join(", ")}`);
    const script = [...answers];
    const tick = (time: string) =>
      runTick(testDb.db, {
        source: "worker",
        now: at(time),
        runCheck: async () => (script.length > 1 ? script.shift() : script[0]) as CheckOutcome,
        wait: async () => {},
      });
    return { id: created.id, tick };
  }

  /** What the receiver was told, in order. */
  const events = () =>
    receiver.calls.map((call) => {
      const body = call.body as { event: string; previousStatus: string };
      return `${body.previousStatus} -> ${body.event}`;
    });

  it("tells the webhook that a monitor went down", async () => {
    const world = await watch([up, down]);

    await world.tick("10:00:00");
    await world.tick("10:00:30");

    const [delivery] = await listDeliveries(testDb.db);
    expect(receiver.calls).toHaveLength(1);
    expect(receiver.calls[0]?.body).toEqual({
      id: delivery?.id,
      event: "down",
      monitor: { id: world.id, name: "example.com", type: "http", url: "https://example.com/" },
      status: "down",
      previousStatus: "up",
      message: "HTTP 503",
      occurredAt: "2026-12-25T10:00:30.000Z",
    });
    expect(delivery?.status).toBe("delivered");
  });

  it("notifies once per outage, not once per failed check", async () => {
    const world = await watch([up, down]);

    await world.tick("10:00:00");
    await world.tick("10:00:30");
    await world.tick("10:01:00");
    await world.tick("10:01:30");

    expect(events()).toEqual(["up -> down"]);
  });

  it("tells the webhook that a monitor recovered", async () => {
    const world = await watch([up, down, up]);

    await world.tick("10:00:00");
    await world.tick("10:00:30");
    await world.tick("10:01:00");
    await world.tick("10:01:30");

    expect(events()).toEqual(["up -> down", "down -> recovered"]);
    expect(receiver.calls[1]?.body).toMatchObject({ status: "up", message: "HTTP 200" });
  });

  it("warns when a monitor becomes degraded, and says when it is back to normal", async () => {
    const world = await watch([up, slow, slow, up]);

    await world.tick("10:00:00");
    await world.tick("10:00:30");
    await world.tick("10:01:00");
    await world.tick("10:01:30");

    expect(events()).toEqual(["up -> degraded", "degraded -> recovered"]);
    expect(receiver.calls[0]?.body).toMatchObject({
      status: "degraded",
      message: "HTTP 200, but slower than 500 ms",
    });
  });

  it("warns when a monitor comes back from an outage degraded", async () => {
    const world = await watch([down, slow, up]);

    await world.tick("10:00:00");
    await world.tick("10:00:30");
    await world.tick("10:01:00");

    expect(events()).toEqual(["pending -> down", "down -> degraded", "degraded -> recovered"]);
  });

  it("says nothing when the first check finds the monitor up", async () => {
    const world = await watch([up]);

    await world.tick("10:00:00");
    await world.tick("10:00:30");

    expect(receiver.calls).toHaveLength(0);
    expect(await listDeliveries(testDb.db)).toEqual([]);
  });

  it("says nothing when a failed check succeeds on a retry", async () => {
    const world = await watch([up, down, up], { retries: 2 });

    await world.tick("10:00:00");
    await world.tick("10:00:30");

    expect(receiver.calls).toHaveLength(0);
  });

  it("says nothing to a channel the monitor does not use", async () => {
    const world = await watch([up, down], { channelIds: [] });

    await world.tick("10:00:00");
    await world.tick("10:00:30");

    expect(receiver.calls).toHaveLength(0);
  });

  it("says nothing when a monitor is paused, nor when it comes back up after that", async () => {
    const world = await watch([down, up]);
    await world.tick("10:00:00");
    receiver.reset();

    await pauseMonitor(testDb.db, world.id, { now: at("10:00:10") });
    await world.tick("10:00:30");
    await resumeMonitor(testDb.db, world.id, { now: at("10:00:40") });
    await world.tick("10:01:00");

    expect(receiver.calls).toHaveLength(0);
  });

  it("sends again, on a later tick, a notification the webhook refused", async () => {
    const world = await watch([up, down]);
    receiver.answerWith(500, 200);

    await world.tick("10:00:00");
    await world.tick("10:00:30"); // goes down; the webhook answers 500
    await world.tick("10:01:00"); // too soon to retry
    expect(receiver.calls).toHaveLength(1);
    await world.tick("10:01:30"); // a minute after the failure

    expect(events()).toEqual(["up -> down", "up -> down"]);
    expect(receiver.calls[1]?.body).toEqual(receiver.calls[0]?.body);
    const [delivery] = await listDeliveries(testDb.db);
    expect(delivery).toMatchObject({ status: "delivered", attempts: 2 });
  });
});
