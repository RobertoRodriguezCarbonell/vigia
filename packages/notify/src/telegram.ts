import type { ChannelAdapter } from "./adapter";
import { expectAccepted, jsonField, postJson } from "./post";
import { notificationParts } from "./texts";

/** How a Telegram channel sends: as a bot, to one chat. The bot's token works as a password. */
export type TelegramChannelConfig = {
  botToken: string;
  /** A number, negative for groups and channels, or the `@name` of a public channel. */
  chatId: string;
};

const BOT_TOKEN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
const CHAT_ID = /^(?:-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{3,31})$/;

/** Telegram has no colours: a sign in front of the headline says the state at a glance. */
const SIGNS = { down: "🔴", degraded: "🟡", recovered: "🟢", test: "🔔" };

/** Telegram's limit for a message. */
const MAX_MESSAGE_LENGTH = 4096;

/** Text as it is, inside Telegram's HTML. */
const plain = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * A Telegram chat, through the Bot API. A notification is a message with the
 * headline in bold after a sign for the state, what the check said, and the
 * details under it. `apiBase` is where the Bot API is; only tests change it.
 */
export function createTelegramAdapter(
  apiBase = "https://api.telegram.org",
): ChannelAdapter<TelegramChannelConfig> {
  return {
    readConfig(input) {
      const botToken = input.botToken?.trim() ?? "";
      const chatId = input.chatId?.trim() ?? "";
      const invalid: string[] = [];
      if (!BOT_TOKEN.test(botToken)) invalid.push("botToken");
      if (!CHAT_ID.test(chatId)) invalid.push("chatId");
      if (invalid.length > 0) return { ok: false, invalid };
      return { ok: true, config: { botToken, chatId }, defaultName: `Telegram ${chatId}` };
    },

    describe: (config) => `chat ${config.chatId}`,

    async send(config, notification, { timeoutMs, locale }) {
      const parts = notificationParts(notification, locale);
      const lines = [
        `${SIGNS[parts.tone]} <b>${plain(parts.headline)}</b>`,
        "",
        plain(parts.message),
      ];
      if (parts.details.length > 0) {
        lines.push("");
        for (const detail of parts.details) {
          lines.push(`<b>${plain(detail.label)}:</b> ${plain(detail.value)}`);
        }
      }
      const text = lines.join("\n");
      const response = await postJson(
        `${apiBase}/bot${config.botToken}/sendMessage`,
        {
          chat_id: config.chatId,
          // Cut before the tags could be: a message past the limit is refused whole.
          text: text.length > MAX_MESSAGE_LENGTH ? plain(parts.headline) : text,
          parse_mode: "HTML",
          // The monitor's address is a detail, not something to preview.
          link_preview_options: { is_disabled: true },
        },
        timeoutMs,
      );
      // "Unauthorized" for a wrong token, "Bad Request: chat not found" for a wrong chat.
      await expectAccepted(response, (body) => jsonField(body, "description"));
    },
  };
}

export const telegramAdapter = createTelegramAdapter();
