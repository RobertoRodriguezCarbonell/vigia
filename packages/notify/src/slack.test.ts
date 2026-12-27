import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { OutgoingNotification } from "./adapter";
import { slackAdapter } from "./slack";
import { type FakeReceiver, startFakeReceiver } from "./testing";
import {
  degradedNotification,
  downNotification,
  recoveredNotification,
  testNotification,
  trickyNotification,
} from "./testing-notifications";

const WEBHOOK = "https://hooks.slack.com/services/T0001ABCD/B0002EFGH/abcDEF123456";

describe("the Slack channel", () => {
  let receiver: FakeReceiver;

  beforeAll(async () => {
    receiver = await startFakeReceiver();
  });

  beforeEach(() => receiver.reset());

  afterAll(async () => {
    await receiver.close();
  });

  const send = (notification: OutgoingNotification, locale: "en" | "es" = "en", timeoutMs = 5000) =>
    slackAdapter.send({ webhookUrl: receiver.url }, notification, { timeoutMs, locale });
  const bodyOf = async (notification: OutgoingNotification, locale: "en" | "es" = "en") => {
    receiver.reset();
    await send(notification, locale);
    return receiver.calls[0]?.body;
  };

  describe("its settings", () => {
    it("takes the address of a Slack incoming webhook", () => {
      expect(slackAdapter.readConfig({ webhookUrl: ` ${WEBHOOK}/ ` })).toEqual({
        ok: true,
        config: { webhookUrl: WEBHOOK },
        defaultName: "Slack",
      });
    });

    it("refuses what is not one", () => {
      const refused = [
        undefined,
        "",
        "not an address",
        "http://hooks.slack.com/services/T0001ABCD/B0002EFGH/abcDEF123456",
        "https://example.com/services/T0001ABCD/B0002EFGH/abcDEF123456",
        "https://hooks.slack.com.example.com/services/T0001ABCD/B0002EFGH/abcDEF123456",
        "https://hooks.slack.com/services/T0001ABCD/B0002EFGH",
        "https://hooks.slack.com/triggers/T0001ABCD/123/abc",
        "https://discord.com/api/webhooks/123/abc",
      ];
      for (const webhookUrl of refused) {
        expect(slackAdapter.readConfig({ webhookUrl }), String(webhookUrl)).toEqual({
          ok: false,
          invalid: ["webhookUrl"],
        });
      }
    });

    it("says where it sends without the part that works as a password", () => {
      const described = slackAdapter.describe({ webhookUrl: WEBHOOK });

      expect(described).toBe("webhook T0001ABCD/B0002EFGH");
      expect(described).not.toContain("abcDEF123456");
    });
  });

  it("posts blocks with the headline in bold, what the check said and the details", async () => {
    await send(downNotification);

    expect(receiver.calls).toHaveLength(1);
    const [call] = receiver.calls;
    expect(call?.method).toBe("POST");
    expect(call?.headers["content-type"]).toBe("application/json");
    expect(call?.body).toEqual({
      text: "Shop is down",
      attachments: [
        {
          color: "#d93025",
          blocks: [
            { type: "section", text: { type: "mrkdwn", text: "*Shop is down*\nHTTP 503" } },
            {
              type: "context",
              elements: [
                { type: "mrkdwn", text: "Address: https://example.com/" },
                { type: "mrkdwn", text: "When: December 25, 2026 at 10:00:00 AM UTC" },
              ],
            },
          ],
        },
      ],
    });
  });

  it("gives each change its own headline and colour", async () => {
    expect(await bodyOf(degradedNotification)).toMatchObject({
      text: "Shop is degraded",
      attachments: [{ color: "#e8a317" }],
    });
    expect(await bodyOf(recoveredNotification)).toMatchObject({
      text: "Shop has recovered",
      attachments: [{ color: "#2e9e5b" }],
    });
  });

  it("writes in the language of the installation", async () => {
    expect(await bodyOf(downNotification, "es")).toMatchObject({
      text: "Shop ha caído",
      attachments: [
        {
          blocks: [
            { text: { text: "*Shop ha caído*\nHTTP 503" } },
            { elements: [{ text: "Dirección: https://example.com/" }, {}] },
          ],
        },
      ],
    });
  });

  it("sends a test as a message of its own, with no made-up details", async () => {
    expect(await bodyOf(testNotification)).toEqual({
      text: "Test notification",
      attachments: [
        {
          color: "#6b7280",
          blocks: [
            {
              type: "section",
              text: {
                type: "mrkdwn",
                text: "*Test notification*\nThis is a test notification from Vigía. If you can read it, the channel works.",
              },
            },
          ],
        },
      ],
    });
  });

  it("shows a name that looks like a mention or a link as it is", async () => {
    expect(await bodyOf(trickyNotification)).toMatchObject({
      text: "&lt;!channel&gt; *Shop* &amp; @everyone is down",
      attachments: [
        {
          blocks: [
            {
              text: {
                text: "*&lt;!channel&gt; *Shop* &amp; @everyone is down*\n&lt;b&gt;HTTP 503&lt;/b&gt; _really_",
              },
            },
            {},
          ],
        },
      ],
    });
  });

  it("fails when Slack refuses it, saying what Slack said", async () => {
    receiver.answerWith({ status: 404, body: "no_service" });
    await expect(send(downNotification)).rejects.toThrow("HTTP 404: no_service");

    receiver.answerWith(500);
    await expect(send(downNotification)).rejects.toThrow("HTTP 500");
  });

  it("fails when no answer comes in time, or nothing listens", async () => {
    receiver.answerWith("hang");
    await expect(send(downNotification, "en", 200)).rejects.toThrow("No answer within 200 ms");

    await expect(
      slackAdapter.send({ webhookUrl: receiver.closedUrl }, downNotification, {
        timeoutMs: 5000,
        locale: "en",
      }),
    ).rejects.toThrow(/ECONNREFUSED/);
  });
});
