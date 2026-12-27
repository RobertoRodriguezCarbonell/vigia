import type { ChannelAdapter } from "./adapter";
import { expectAccepted, postJson } from "./post";
import { notificationParts } from "./texts";

/** Where a Slack channel sends: the address of an incoming webhook, which works as a password. */
export type SlackChannelConfig = {
  webhookUrl: string;
};

const HOST = "hooks.slack.com";
const WEBHOOK_PATH = /^\/services\/([A-Z0-9]+)\/([A-Z0-9]+)\/([A-Za-z0-9]+)\/?$/;
const MAX_URL_LENGTH = 500;

/** The bar down the side of the message, in the colours the dashboard uses for each state. */
const COLOURS = { down: "#d93025", degraded: "#e8a317", recovered: "#2e9e5b", test: "#6b7280" };

/** Slack's limit for the text of a section. */
const MAX_SECTION_LENGTH = 3000;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * Text as it is. In Slack's markup `<…>` makes links and mentions, so a
 * monitor called `<!channel>` must not notify the whole channel.
 */
const plain = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * A Slack channel, through an incoming webhook. A notification is a block
 * with the headline in bold and what the check said, the details in small
 * print under it, and a bar in the colour of the state.
 */
export const slackAdapter: ChannelAdapter<SlackChannelConfig> = {
  readConfig(input) {
    const text = input.webhookUrl?.trim() ?? "";
    const url = text.length <= MAX_URL_LENGTH && URL.canParse(text) ? new URL(text) : null;
    const match = url && WEBHOOK_PATH.exec(url.pathname);
    if (!url || !match || url.protocol !== "https:" || url.hostname !== HOST) {
      return { ok: false, invalid: ["webhookUrl"] };
    }
    return {
      ok: true,
      config: { webhookUrl: `https://${HOST}/services/${match[1]}/${match[2]}/${match[3]}` },
      defaultName: "Slack",
    };
  },

  // The first two parts say which workspace and which webhook; the last one is the secret.
  describe: (config) => {
    const match = WEBHOOK_PATH.exec(new URL(config.webhookUrl).pathname);
    return match ? `webhook ${match[1]}/${match[2]}` : "webhook";
  },

  async send(config, notification, { timeoutMs, locale }) {
    const parts = notificationParts(notification, locale);
    const blocks: unknown[] = [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: cut(`*${plain(parts.headline)}*\n${plain(parts.message)}`, MAX_SECTION_LENGTH),
        },
      },
    ];
    if (parts.details.length > 0) {
      blocks.push({
        type: "context",
        elements: parts.details.map((detail) => ({
          type: "mrkdwn",
          text: cut(`${plain(detail.label)}: ${plain(detail.value)}`, MAX_SECTION_LENGTH),
        })),
      });
    }
    const response = await postJson(
      config.webhookUrl,
      {
        // What a notification on a phone or a screen reader gets.
        text: plain(parts.headline),
        attachments: [{ color: COLOURS[parts.tone], blocks }],
      },
      timeoutMs,
    );
    // Slack says what was wrong in a word: "no_service", "invalid_payload".
    await expectAccepted(response);
  },
};
