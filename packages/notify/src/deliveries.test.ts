import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createChannel,
  deliverDueNotifications,
  enqueueNotifications,
  listDeliveries,
  listRecentDeliveries,
  type Notification,
  sendTestNotification,
} from "./index";
import { type FakeReceiver, startFakeReceiver } from "./testing";
import { type FakeMailbox, startFakeMailbox } from "./testing-mailbox";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

describe("notification deliveries", () => {
  let testDb: TestDatabase;
  let receiver: FakeReceiver;
  let mailbox: FakeMailbox;
  let monitorId: string;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    receiver = await startFakeReceiver();
    mailbox = await startFakeMailbox();
  });

  beforeEach(async () => {
    receiver.reset();
    mailbox.reset();
    await testDb.db.delete(schema.settings);
    await testDb.db.delete(schema.notificationChannels);
    await testDb.db.delete(schema.monitors);
    const [row] = await testDb.db
      .insert(schema.monitors)
      .values({
        name: "Shop",
        type: "http",
        config: { url: "https://example.com/", acceptedStatusCodes: "200-299", expectedText: null },
        intervalSeconds: 60,
        timeoutSeconds: 10,
        nextCheckAt: at("10:00:00"),
        createdAt: at("10:00:00"),
      })
      .returning({ id: schema.monitors.id });
    monitorId = (row as { id: string }).id;
  });

  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    await mailbox.close();
    await receiver.close();
    await testDb.destroy();
  });

  const wentDown = (): Notification => ({
    event: "down",
    monitor: { id: monitorId, name: "Shop", type: "http", url: "https://example.com/" },
    status: "down",
    previousStatus: "up",
    message: "HTTP 503",
    occurredAt: "2026-12-25T10:00:00.000Z",
  });

  async function webhook(url: string, monitorIds: string[] = [monitorId]) {
    const result = await createChannel(
      testDb.db,
      { type: "webhook", config: { url }, monitorIds },
      { now: at("09:00:00") },
    );
    if (!result.ok) throw new Error(`Invalid channel: ${result.invalid.join(", ")}`);
    return result.id;
  }

  async function email(monitorIds: string[] = [monitorId]) {
    const result = await createChannel(
      testDb.db,
      {
        type: "email",
        name: "Ana",
        config: {
          host: mailbox.host,
          port: String(mailbox.port),
          security: "none",
          from: "vigia@example.com",
          to: "ana@example.com",
        },
        monitorIds,
      },
      { now: at("09:00:00") },
    );
    if (!result.ok) throw new Error(`Invalid channel: ${result.invalid.join(", ")}`);
    return result.id;
  }

  const speakSpanish = () =>
    testDb.db.insert(schema.settings).values({ id: 1, defaultLocale: "es" });

  const deliver = (time: string) =>
    deliverDueNotifications(testDb.db, { now: at(time), timeoutMs: 2000 });

  it("queues one delivery for each channel attached to the monitor", async () => {
    const first = await webhook(receiver.url);
    const second = await webhook(`${receiver.url}/second`);
    await webhook(`${receiver.url}/unrelated`, []);

    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    const deliveries = await listDeliveries(testDb.db);
    expect(deliveries.map((delivery) => delivery.channelId).sort()).toEqual([first, second].sort());
    for (const delivery of deliveries) {
      expect(delivery).toMatchObject({
        monitorId,
        notification: wentDown(),
        status: "pending",
        attempts: 0,
        lastError: null,
        deliveredAt: null,
      });
    }
    expect(receiver.calls).toHaveLength(0);
  });

  it("sends a queued notification and records that it arrived", async () => {
    await webhook(receiver.url);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    const summary = await deliver("10:00:00");

    const [delivery] = await listDeliveries(testDb.db);
    expect(summary).toEqual({ delivered: 1, failed: 0 });
    expect(receiver.calls).toHaveLength(1);
    expect(receiver.calls[0]?.body).toEqual({ id: delivery?.id, ...wentDown() });
    expect(delivery).toMatchObject({
      status: "delivered",
      attempts: 1,
      lastError: null,
      deliveredAt: at("10:00:00"),
    });
  });

  it("sends each notification only once", async () => {
    await webhook(receiver.url);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    await deliver("10:00:00");
    await deliver("10:00:05");
    await deliver("12:00:00");

    expect(receiver.calls).toHaveLength(1);
  });

  it("sends a notification once when two ticks overlap", async () => {
    await webhook(receiver.url);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    await Promise.all([deliver("10:00:00"), deliver("10:00:00"), deliver("10:00:00")]);

    expect(receiver.calls).toHaveLength(1);
  });

  it("keeps a failed delivery, with the reason, to try again", async () => {
    await webhook(receiver.url);
    receiver.answerWith(503);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    const summary = await deliver("10:00:00");

    const [delivery] = await listDeliveries(testDb.db);
    expect(summary).toEqual({ delivered: 0, failed: 1 });
    expect(delivery).toMatchObject({
      status: "pending",
      attempts: 1,
      lastError: "HTTP 503",
      deliveredAt: null,
    });
  });

  it("retries a failed delivery, waiting longer each time", async () => {
    await webhook(receiver.url);
    receiver.answerWith(500, 500, 200);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    await deliver("10:00:00"); // fails
    await deliver("10:00:59");
    expect(receiver.calls).toHaveLength(1);
    await deliver("10:01:00"); // one minute later: fails again
    expect(receiver.calls).toHaveLength(2);
    await deliver("10:02:00"); // another minute is no longer enough
    await deliver("10:05:59");
    expect(receiver.calls).toHaveLength(2);
    await deliver("10:06:00"); // five minutes after the second failure
    expect(receiver.calls).toHaveLength(3);

    const [delivery] = await listDeliveries(testDb.db);
    expect(delivery).toMatchObject({
      status: "delivered",
      attempts: 3,
      lastError: null,
      deliveredAt: at("10:06:00"),
    });
    // Every attempt says the same thing, under the same id.
    expect(receiver.calls[2]?.body).toEqual(receiver.calls[0]?.body);
  });

  it("gives up after five attempts", async () => {
    await webhook(receiver.url);
    receiver.answerWith(500);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    // Far enough apart for any wait to have passed.
    for (const day of ["26", "27", "28", "29", "30", "31"]) {
      await deliverDueNotifications(testDb.db, {
        now: new Date(`2026-12-${day}T10:00:00Z`),
        timeoutMs: 2000,
      });
    }

    const [delivery] = await listDeliveries(testDb.db);
    expect(receiver.calls).toHaveLength(5);
    expect(delivery).toMatchObject({ status: "failed", attempts: 5, lastError: "HTTP 500" });
  });

  it("tries again a delivery whose tick died before finishing it", async () => {
    await webhook(receiver.url);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });
    // A tick claimed it and never came back.
    await testDb.db
      .update(schema.notificationDeliveries)
      .set({ attempts: 1, nextAttemptAt: at("10:02:00") });

    await deliver("10:01:59");
    expect(receiver.calls).toHaveLength(0);
    await deliver("10:02:00");

    expect(receiver.calls).toHaveLength(1);
  });

  it("delivers to the other channels when one of them fails", async () => {
    await webhook(receiver.closedUrl);
    await webhook(receiver.url);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    const summary = await deliver("10:00:00");

    expect(summary).toEqual({ delivered: 1, failed: 1 });
    expect(receiver.calls).toHaveLength(1);
  });

  it("writes to people in English until the installation has a language", async () => {
    await email();
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    await deliver("10:00:00");

    expect(mailbox.mails.map((mail) => mail.subject)).toEqual(["[Vigía] Shop is down"]);
  });

  it("writes to people in the language of the installation", async () => {
    await speakSpanish();
    await email();
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });

    await deliver("10:00:00");

    expect(mailbox.mails.map((mail) => mail.subject)).toEqual(["[Vigía] Shop ha caído"]);
  });

  it("fails a delivery, saying why, when the settings of its channel cannot be read", async () => {
    await webhook(receiver.url);
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });
    vi.stubEnv("VIGIA_SECRET", "another-secret-of-at-least-32-characters");

    const summary = await deliver("10:00:00");

    const [delivery] = await listDeliveries(testDb.db);
    expect(summary).toEqual({ delivered: 0, failed: 1 });
    expect(receiver.calls).toHaveLength(0);
    expect(delivery?.status).toBe("pending");
    expect(delivery?.lastError).toMatch(/VIGIA_SECRET/);
  });

  describe("a test notification", () => {
    it("is sent at once and recorded as delivered", async () => {
      const channelId = await webhook(receiver.url, []);

      const result = await sendTestNotification(testDb.db, channelId, { now: at("10:00:00") });

      const [delivery] = await listDeliveries(testDb.db);
      expect(result).toEqual({ ok: true });
      expect(receiver.calls).toHaveLength(1);
      expect(receiver.calls[0]?.body).toEqual({
        id: delivery?.id,
        event: "test",
        monitor: {
          id: "00000000-0000-0000-0000-000000000000",
          name: "Test monitor",
          type: "http",
          url: "https://example.com/",
        },
        status: "up",
        previousStatus: "up",
        message: "This is a test notification from Vigía. If you can read it, the channel works.",
        occurredAt: "2026-12-25T10:00:00.000Z",
      });
      expect(delivery).toMatchObject({
        channelId,
        monitorId: null,
        status: "delivered",
        attempts: 1,
        lastError: null,
        deliveredAt: at("10:00:00"),
      });
    });

    it("follows the language of the installation", async () => {
      await speakSpanish();
      const channelId = await email([]);

      await sendTestNotification(testDb.db, channelId, { now: at("10:00:00") });

      const [mail] = mailbox.mails;
      expect(mail?.subject).toBe("[Vigía] Aviso de prueba");
      expect(mail?.text).toContain("Este es un aviso de prueba de Vigía.");
    });

    it("says why it failed, and is not tried again", async () => {
      const channelId = await webhook(receiver.url, []);
      receiver.answerWith(500);

      const result = await sendTestNotification(testDb.db, channelId, { now: at("10:00:00") });
      await deliver("12:00:00");

      const [delivery] = await listDeliveries(testDb.db);
      expect(result).toEqual({ ok: false, reason: "failed", error: "HTTP 500" });
      expect(receiver.calls).toHaveLength(1);
      expect(delivery).toMatchObject({ status: "failed", attempts: 1, lastError: "HTTP 500" });
    });

    it("says so when the channel does not exist", async () => {
      const gone = "5d0f6f0e-0000-4000-8000-000000000000";

      expect(await sendTestNotification(testDb.db, gone)).toEqual({
        ok: false,
        reason: "notFound",
      });
      expect(await sendTestNotification(testDb.db, "not-an-id")).toEqual({
        ok: false,
        reason: "notFound",
      });
      expect(await listDeliveries(testDb.db)).toEqual([]);
    });
  });

  it("lists the latest deliveries, newest first, with the name of their channel", async () => {
    await email();
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });
    await enqueueNotifications(
      testDb.db,
      { ...wentDown(), event: "recovered", status: "up", previousStatus: "down" },
      { now: at("10:05:00") },
    );
    await enqueueNotifications(testDb.db, wentDown(), { now: at("10:10:00") });

    const recent = await listRecentDeliveries(testDb.db, { limit: 2 });

    expect(recent.map((delivery) => [delivery.channelName, delivery.notification.event])).toEqual([
      ["Ana", "down"],
      ["Ana", "recovered"],
    ]);
    expect(recent[0]?.createdAt).toEqual(at("10:10:00"));
  });
});
