import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ChannelAdapter, OutgoingNotification } from "./adapter";
import { createTelegramAdapter, type TelegramChannelConfig, telegramAdapter } from "./telegram";
import { type FakeReceiver, startFakeReceiver } from "./testing";
import {
  degradedNotification,
  downNotification,
  recoveredNotification,
  testNotification,
  trickyNotification,
} from "./testing-notifications";

const BOT_TOKEN = "123456789:AAExampleTokenOfThirtyFiveCharacters_-x";
const config: TelegramChannelConfig = { botToken: BOT_TOKEN, chatId: "-1001234567890" };

describe("the Telegram channel", () => {
  let receiver: FakeReceiver;
  /** The adapter, talking to the fake receiver instead of Telegram. */
  let adapter: ChannelAdapter<TelegramChannelConfig>;

  beforeAll(async () => {
    receiver = await startFakeReceiver();
    adapter = createTelegramAdapter(new URL(receiver.url).origin);
  });

  beforeEach(() => receiver.reset());

  afterAll(async () => {
    await receiver.close();
  });

  const send = (notification: OutgoingNotification, locale: "en" | "es" = "en", timeoutMs = 5000) =>
    adapter.send(config, notification, { timeoutMs, locale });
  const textOf = async (notification: OutgoingNotification, locale: "en" | "es" = "en") => {
    receiver.reset();
    await send(notification, locale);
    const body = receiver.calls[0]?.body as { text: string } | undefined;
    return body?.text ?? "";
  };

  describe("its settings", () => {
    it("takes the token of a bot and the chat to write to", () => {
      const read = telegramAdapter.readConfig({
        botToken: ` ${BOT_TOKEN} `,
        chatId: " -1001234567890 ",
      });

      expect(read).toEqual({
        ok: true,
        config: { botToken: BOT_TOKEN, chatId: "-1001234567890" },
        defaultName: "Telegram -1001234567890",
      });
      for (const chatId of ["123456789", "@vigia_alerts"]) {
        expect(telegramAdapter.readConfig({ botToken: BOT_TOKEN, chatId }), chatId).toMatchObject({
          ok: true,
        });
      }
    });

    it("refuses a token or a chat that cannot be one", () => {
      const invalidOf = (input: Record<string, string | undefined>) => {
        const read = telegramAdapter.readConfig(input);
        return read.ok ? [] : read.invalid;
      };

      expect(invalidOf({})).toEqual(["botToken", "chatId"]);
      for (const botToken of ["", "abc", "123456789", "bot123456789:short", `${BOT_TOKEN}/../x`]) {
        expect(invalidOf({ botToken, chatId: "123" }), botToken).toEqual(["botToken"]);
      }
      for (const chatId of ["", "my chat", "@x", "https://t.me/vigia", "12.5"]) {
        expect(invalidOf({ botToken: BOT_TOKEN, chatId }), chatId).toEqual(["chatId"]);
      }
    });

    it("says where it sends without the token", () => {
      const described = telegramAdapter.describe(config);

      expect(described).toBe("chat -1001234567890");
      expect(described).not.toContain("AAExample");
    });
  });

  it("asks the bot to send a message to the chat, with the headline in bold after a sign", async () => {
    await send(downNotification);

    expect(receiver.calls).toHaveLength(1);
    const [call] = receiver.calls;
    expect(call?.method).toBe("POST");
    expect(call?.path).toBe(`/bot${BOT_TOKEN}/sendMessage`);
    expect(call?.headers["content-type"]).toBe("application/json");
    expect(call?.body).toEqual({
      chat_id: "-1001234567890",
      text: [
        "🔴 <b>Shop is down</b>",
        "",
        "HTTP 503",
        "",
        "<b>Address:</b> https://example.com/",
        "<b>When:</b> December 25, 2026 at 10:00:00 AM UTC",
      ].join("\n"),
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  });

  it("gives each change its own headline and sign", async () => {
    expect(await textOf(degradedNotification)).toMatch(
      /^🟡 <b>Shop is degraded<\/b>\n\nHTTP 200, but slower than 500 ms\n/,
    );
    expect(await textOf(recoveredNotification)).toMatch(/^🟢 <b>Shop has recovered<\/b>\n/);
  });

  it("writes in the language of the installation", async () => {
    const text = await textOf(downNotification, "es");

    expect(text).toMatch(/^🔴 <b>Shop ha caído<\/b>\n/);
    expect(text).toContain("<b>Dirección:</b> https://example.com/");
  });

  it("sends a test as a message of its own, with no made-up details", async () => {
    expect(await textOf(testNotification)).toBe(
      "🔔 <b>Test notification</b>\n\nThis is a test notification from Vigía. If you can read it, the channel works.",
    );
  });

  it("shows a name that looks like markup as it is", async () => {
    expect(await textOf(trickyNotification)).toMatch(
      /^🔴 <b>&lt;!channel&gt; \*Shop\* &amp; @everyone is down<\/b>\n\n&lt;b&gt;HTTP 503&lt;\/b&gt; _really_\n/,
    );
  });

  it("fails when Telegram refuses it, saying what Telegram said, and never the token", async () => {
    receiver.answerWith({
      status: 400,
      body: '{"ok":false,"error_code":400,"description":"Bad Request: chat not found"}',
    });
    await expect(send(downNotification)).rejects.toThrow("HTTP 400: Bad Request: chat not found");

    receiver.answerWith({
      status: 401,
      body: '{"ok":false,"error_code":401,"description":"Unauthorized"}',
    });
    const refusal = await send(downNotification).catch((error: Error) => error.message);
    expect(refusal).toBe("HTTP 401: Unauthorized");
    expect(refusal).not.toContain("AAExample");
  });

  it("fails when no answer comes in time, or nothing listens, without repeating the token", async () => {
    receiver.answerWith("hang");
    await expect(send(downNotification, "en", 200)).rejects.toThrow("No answer within 200 ms");

    const nowhere = createTelegramAdapter(new URL(receiver.closedUrl).origin);
    const failure = await nowhere
      .send(config, downNotification, { timeoutMs: 5000, locale: "en" })
      .catch((error: Error) => error.message);
    expect(failure).toMatch(/ECONNREFUSED/);
    expect(failure).not.toContain("AAExample");
  });
});
