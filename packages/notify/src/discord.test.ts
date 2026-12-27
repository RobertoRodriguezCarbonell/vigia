import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { OutgoingNotification } from "./adapter";
import { discordAdapter } from "./discord";
import { type FakeReceiver, startFakeReceiver } from "./testing";
import {
  degradedNotification,
  downNotification,
  recoveredNotification,
  testNotification,
  trickyNotification,
} from "./testing-notifications";

const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/abc-DEF_123";

describe("the Discord channel", () => {
  let receiver: FakeReceiver;

  beforeAll(async () => {
    receiver = await startFakeReceiver();
  });

  beforeEach(() => receiver.reset());

  afterAll(async () => {
    await receiver.close();
  });

  const send = (notification: OutgoingNotification, locale: "en" | "es" = "en", timeoutMs = 5000) =>
    discordAdapter.send({ webhookUrl: receiver.url }, notification, { timeoutMs, locale });
  const embedOf = async (notification: OutgoingNotification, locale: "en" | "es" = "en") => {
    receiver.reset();
    await send(notification, locale);
    const body = receiver.calls[0]?.body as { embeds: Record<string, unknown>[] } | undefined;
    return body?.embeds[0];
  };

  describe("its settings", () => {
    it("takes the address of a Discord webhook, and writes it one way", () => {
      const read = discordAdapter.readConfig({
        webhookUrl:
          " https://discordapp.com/api/v10/webhooks/123456789012345678/abc-DEF_123?wait=true ",
      });

      expect(read).toEqual({
        ok: true,
        config: {
          webhookUrl: "https://discordapp.com/api/webhooks/123456789012345678/abc-DEF_123",
        },
        defaultName: "Discord",
      });
    });

    it("refuses what is not one", () => {
      const refused = [
        undefined,
        "",
        "not an address",
        "http://discord.com/api/webhooks/123/abc",
        "https://example.com/api/webhooks/123/abc",
        "https://discord.com.example.com/api/webhooks/123/abc",
        "https://discord.com/api/webhooks/123",
        "https://discord.com/channels/123/456",
        "https://hooks.slack.com/services/T000/B000/XXXX",
      ];
      for (const webhookUrl of refused) {
        expect(discordAdapter.readConfig({ webhookUrl }), String(webhookUrl)).toEqual({
          ok: false,
          invalid: ["webhookUrl"],
        });
      }
    });

    it("says where it sends without the part that works as a password", () => {
      const described = discordAdapter.describe({ webhookUrl: WEBHOOK });

      expect(described).toBe("webhook 123456789012345678");
      expect(described).not.toContain("abc-DEF_123");
    });
  });

  it("posts an embed with the headline, what the check said, the details and when", async () => {
    await send(downNotification);

    expect(receiver.calls).toHaveLength(1);
    const [call] = receiver.calls;
    expect(call?.method).toBe("POST");
    expect(call?.headers["content-type"]).toBe("application/json");
    expect(call?.body).toEqual({
      username: "Vigía",
      embeds: [
        {
          title: "Shop is down",
          description: "HTTP 503",
          color: 0xd93025,
          fields: [
            { name: "Address", value: "https://example.com/" },
            { name: "When", value: "December 25, 2026 at 10:00:00 AM UTC" },
          ],
          timestamp: "2026-12-25T10:00:00.000Z",
        },
      ],
      allowed_mentions: { parse: [] },
    });
  });

  it("gives each change its own headline and colour", async () => {
    expect(await embedOf(degradedNotification)).toMatchObject({
      title: "Shop is degraded",
      description: "HTTP 200, but slower than 500 ms",
      color: 0xe8a317,
    });
    expect(await embedOf(recoveredNotification)).toMatchObject({
      title: "Shop has recovered",
      color: 0x2e9e5b,
    });
  });

  it("writes in the language of the installation", async () => {
    expect(await embedOf(downNotification, "es")).toMatchObject({
      title: "Shop ha caído",
      fields: [{ name: "Dirección" }, { name: "Cuándo" }],
    });
  });

  it("sends a test as a message of its own, with no made-up details", async () => {
    expect(await embedOf(testNotification)).toMatchObject({
      title: "Test notification",
      description: "This is a test notification from Vigía. If you can read it, the channel works.",
      color: 0x6b7280,
      fields: [],
    });
  });

  it("shows a name that looks like markup as it is, and mentions nobody", async () => {
    const embed = await embedOf(trickyNotification);

    expect(embed).toMatchObject({
      title: "<!channel\\> \\*Shop\\* & @everyone is down",
      description: "<b\\>HTTP 503</b\\> \\_really\\_",
    });
    expect(receiver.calls[0]?.body).toMatchObject({ allowed_mentions: { parse: [] } });
  });

  it("fails when Discord refuses it, saying what Discord said", async () => {
    receiver.answerWith({ status: 404, body: '{"message": "Unknown Webhook", "code": 10015}' });
    await expect(send(downNotification)).rejects.toThrow("HTTP 404: Unknown Webhook");

    receiver.answerWith(429);
    await expect(send(downNotification)).rejects.toThrow("HTTP 429");
  });

  it("fails when no answer comes in time, or nothing listens", async () => {
    receiver.answerWith("hang");
    await expect(send(downNotification, "en", 200)).rejects.toThrow("No answer within 200 ms");

    await expect(
      discordAdapter.send({ webhookUrl: receiver.closedUrl }, downNotification, {
        timeoutMs: 5000,
        locale: "en",
      }),
    ).rejects.toThrow(/ECONNREFUSED/);
  });
});
