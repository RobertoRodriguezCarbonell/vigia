import type { ChannelAdapter } from "./adapter";
import { postJson } from "./post";

/** Where a webhook channel sends its notifications. */
export type WebhookChannelConfig = {
  url: string;
};

const MAX_URL_LENGTH = 2000;

/**
 * A generic webhook: the notification is posted as JSON to an address the
 * user chose. Any 2xx answer counts as delivered.
 */
export const webhookAdapter: ChannelAdapter<WebhookChannelConfig> = {
  readConfig(input) {
    const text = input.url?.trim() ?? "";
    if (text.length > MAX_URL_LENGTH || !URL.canParse(text)) return { ok: false, invalid: ["url"] };
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { ok: false, invalid: ["url"] };
    }
    // An address with a login in it cannot be posted to, and it would be shown
    // in the list of channels and kept in the errors of its deliveries.
    if (url.username !== "" || url.password !== "") return { ok: false, invalid: ["url"] };
    return { ok: true, config: { url: url.href }, defaultName: url.host };
  },

  describe: (config) => config.url,

  async send(config, notification, { timeoutMs }) {
    const response = await postJson(config.url, notification, timeoutMs);
    // Nothing in the body is needed; let the connection go.
    await response.body?.cancel();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  },
};
