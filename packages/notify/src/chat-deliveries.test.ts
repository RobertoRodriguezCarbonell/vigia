import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createChannel,
  deliverDueNotifications,
  enqueueNotifications,
  listChannels,
  listDeliveries,
  type Notification,
  sendTestNotification,
} from "./index";
import { seal } from "./secrets";
import { type FakeReceiver, startFakeReceiver } from "./testing";

const at = (time: string) => new Date(`2026-12-25T${time}Z`);

const DISCORD = "https://discord.com/api/webhooks/123456789012345678/abc-DEF_123";
const SLACK = "https://hooks.slack.com/services/T0001ABCD/B0002EFGH/abcDEF123456";
const BOT_TOKEN = "123456789:AAExampleTokenOfThirtyFiveCharacters_-x";

describe("chat channels", () => {
  let testDb: TestDatabase;
  let receiver: FakeReceiver;
  let monitorId: string;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    receiver = await startFakeReceiver();
  });

  beforeEach(async () => {
    receiver.reset();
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

  afterAll(async () => {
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

  it("can be added, attached to monitors, and listed without what works as a password", async () => {
    const inputs = [
      { type: "discord", config: { webhookUrl: DISCORD } },
      { type: "slack", config: { webhookUrl: SLACK } },
      { type: "telegram", config: { botToken: BOT_TOKEN, chatId: "-1001234567890" } },
    ] as const;
    // A minute apart, so the list has them in this order.
    for (const [index, input] of inputs.entries()) {
      const result = await createChannel(
        testDb.db,
        { ...input, monitorIds: [monitorId] },
        { now: at(`09:0${index}:00`) },
      );
      expect(result, input.type).toMatchObject({ ok: true });
    }

    const channels = await listChannels(testDb.db);
    expect(
      channels.map(({ type, name, destination, monitorIds }) => ({
        type,
        name,
        destination,
        monitorIds,
      })),
    ).toEqual([
      {
        type: "discord",
        name: "Discord",
        destination: "webhook 123456789012345678",
        monitorIds: [monitorId],
      },
      {
        type: "slack",
        name: "Slack",
        destination: "webhook T0001ABCD/B0002EFGH",
        monitorIds: [monitorId],
      },
      {
        type: "telegram",
        name: "Telegram -1001234567890",
        destination: "chat -1001234567890",
        monitorIds: [monitorId],
      },
    ]);
    const listed = JSON.stringify(channels);
    for (const secret of ["abc-DEF_123", "abcDEF123456", "AAExample"]) {
      expect(listed, secret).not.toContain(secret);
    }
    const stored = JSON.stringify(await testDb.db.select().from(schema.notificationChannels));
    for (const secret of ["abc-DEF_123", "abcDEF123456", "AAExample", "hooks.slack.com"]) {
      expect(stored, secret).not.toContain(secret);
    }
  });

  it("says which settings cannot be used, and saves nothing", async () => {
    const attempts = [
      [{ type: "discord", config: { webhookUrl: SLACK } }, ["webhookUrl"]],
      [{ type: "slack", config: { webhookUrl: DISCORD } }, ["webhookUrl"]],
      [{ type: "telegram", config: { botToken: "nope", chatId: "" } }, ["botToken", "chatId"]],
    ] as const;
    for (const [input, invalid] of attempts) {
      expect(await createChannel(testDb.db, input), input.type).toEqual({ ok: false, invalid });
    }
    expect(await listChannels(testDb.db)).toEqual([]);
  });

  describe("through the same queue as every channel", () => {
    /**
     * A chat channel whose address is the fake receiver. Saved directly: the
     * form only takes the real addresses of each platform.
     */
    async function chatChannel(type: "discord" | "slack") {
      const [row] = await testDb.db
        .insert(schema.notificationChannels)
        .values({
          name: type,
          type,
          config: seal({ webhookUrl: receiver.url }),
          createdAt: at("09:00:00"),
        })
        .returning({ id: schema.notificationChannels.id });
      const id = (row as { id: string }).id;
      await testDb.db.insert(schema.monitorChannels).values({ monitorId, channelId: id });
      return id;
    }
    const deliver = (time: string) =>
      deliverDueNotifications(testDb.db, { now: at(time), timeoutMs: 2000 });

    it("stores a delivery, sends it, and marks it delivered", async () => {
      await chatChannel("discord");
      await chatChannel("slack");

      await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });
      const summary = await deliver("10:00:05");

      expect(summary).toEqual({ delivered: 2, failed: 0 });
      expect(receiver.calls).toHaveLength(2);
      const bodies = receiver.calls.map((call) => call.body as Record<string, unknown>);
      expect(bodies.find((body) => "embeds" in body)).toMatchObject({
        embeds: [{ title: "Shop is down" }],
      });
      expect(bodies.find((body) => "attachments" in body)).toMatchObject({ text: "Shop is down" });
      expect((await listDeliveries(testDb.db)).map((delivery) => delivery.status)).toEqual([
        "delivered",
        "delivered",
      ]);
    });

    it("keeps what the platform said when it refuses, and tries again later", async () => {
      await chatChannel("discord");
      await enqueueNotifications(testDb.db, wentDown(), { now: at("10:00:00") });
      receiver.answerWith({ status: 429, body: '{"message": "You are being rate limited."}' }, 204);

      expect(await deliver("10:00:05")).toEqual({ delivered: 0, failed: 1 });
      const [waiting] = await listDeliveries(testDb.db);
      expect(waiting).toMatchObject({
        status: "pending",
        attempts: 1,
        lastError: "HTTP 429: You are being rate limited.",
      });

      // Not yet: the next attempt has its own time.
      expect(await deliver("10:00:10")).toEqual({ delivered: 0, failed: 0 });
      const retryAt = (waiting as { nextAttemptAt: Date }).nextAttemptAt;
      const summary = await deliverDueNotifications(testDb.db, { now: retryAt, timeoutMs: 2000 });

      expect(summary).toEqual({ delivered: 1, failed: 0 });
      expect(await listDeliveries(testDb.db)).toMatchObject([{ status: "delivered", attempts: 2 }]);
    });

    it("answers the test button, and keeps how it went", async () => {
      const working = await chatChannel("slack");
      expect(await sendTestNotification(testDb.db, working, { now: at("10:00:00") })).toEqual({
        ok: true,
      });
      expect(receiver.calls[0]?.body).toMatchObject({ text: "Test notification" });

      receiver.answerWith({ status: 404, body: "no_service" });
      const result = await sendTestNotification(testDb.db, working, { now: at("10:01:00") });

      expect(result).toEqual({ ok: false, reason: "failed", error: "HTTP 404: no_service" });
      expect((await listDeliveries(testDb.db)).map((delivery) => delivery.status)).toEqual([
        "delivered",
        "failed",
      ]);
    });
  });
});
