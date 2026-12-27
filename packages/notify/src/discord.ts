import type { ChannelAdapter } from "./adapter";
import { expectAccepted, jsonField, postJson } from "./post";
import { notificationParts } from "./texts";

/** Where a Discord channel sends: the address of a webhook, which works as a password. */
export type DiscordChannelConfig = {
  webhookUrl: string;
};

const HOSTS = ["discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"];
const WEBHOOK_PATH = /^\/api(?:\/v\d+)?\/webhooks\/(\d+)\/([\w-]+)\/?$/;
const MAX_URL_LENGTH = 500;

/** The bar down the side of the message, in the colours the dashboard uses for each state. */
const COLOURS = { down: 0xd93025, degraded: 0xe8a317, recovered: 0x2e9e5b, test: 0x6b7280 };

/** Discord's own limits; what goes past them is refused whole. */
const MAX_TITLE_LENGTH = 256;
const MAX_DESCRIPTION_LENGTH = 4096;
const MAX_FIELD_LENGTH = 1024;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** Text as it is, not as Markdown: a monitor called `*shop*` is not in bold. */
const plain = (text: string) => text.replace(/[\\*_~`|>[\]()#-]/g, "\\$&");

/**
 * A Discord channel, through one of its webhooks. A notification is an embed:
 * a title, what the check said, and a bar in the colour of the state.
 */
export const discordAdapter: ChannelAdapter<DiscordChannelConfig> = {
  readConfig(input) {
    const text = input.webhookUrl?.trim() ?? "";
    const url = text.length <= MAX_URL_LENGTH && URL.canParse(text) ? new URL(text) : null;
    const match = url && WEBHOOK_PATH.exec(url.pathname);
    if (!url || !match || url.protocol !== "https:" || !HOSTS.includes(url.hostname)) {
      return { ok: false, invalid: ["webhookUrl"] };
    }
    return {
      ok: true,
      // Written one way, without whatever options came after it.
      config: { webhookUrl: `https://${url.hostname}/api/webhooks/${match[1]}/${match[2]}` },
      defaultName: "Discord",
    };
  },

  // The number says which webhook it is; what comes after it is the secret.
  describe: (config) => {
    const id = WEBHOOK_PATH.exec(new URL(config.webhookUrl).pathname)?.[1];
    return id ? `webhook ${id}` : "webhook";
  },

  async send(config, notification, { timeoutMs, locale }) {
    const parts = notificationParts(notification, locale);
    const response = await postJson(
      config.webhookUrl,
      {
        username: "Vigía",
        embeds: [
          {
            title: cut(plain(parts.headline), MAX_TITLE_LENGTH),
            description: cut(plain(parts.message), MAX_DESCRIPTION_LENGTH),
            color: COLOURS[parts.tone],
            fields: parts.details.map((detail) => ({
              name: detail.label,
              value: cut(plain(detail.value), MAX_FIELD_LENGTH),
            })),
            timestamp: notification.occurredAt,
          },
        ],
        // A monitor called @everyone does not call everyone.
        allowed_mentions: { parse: [] },
      },
      timeoutMs,
    );
    await expectAccepted(response, (body) => jsonField(body, "message"));
  },
};
