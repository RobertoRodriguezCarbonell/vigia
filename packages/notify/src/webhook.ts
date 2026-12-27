import type { ChannelAdapter } from "./adapter";

/** Where a webhook channel sends its notifications. */
export type WebhookChannelConfig = {
  url: string;
};

const MAX_URL_LENGTH = 2000;

/**
 * A generic webhook: the notification is posted as JSON to an address the
 * user chose. Any 2xx answer counts as delivered. Redirects are not followed:
 * a redirected POST usually arrives as a GET with no body, which would look
 * delivered without being so.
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
    let response: Response;
    try {
      response = await fetch(config.url, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "Vigia" },
        body: JSON.stringify(notification),
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new Error(`No answer within ${timeoutMs} ms`);
      }
      throw new Error(describeFailure(error));
    }
    // Nothing in the body is needed; let the connection go.
    await response.body?.cancel();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  },
};

/** fetch hides the reason ("fetch failed") one level down. */
function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause;
  if (cause instanceof Error && cause.message) return cause.message;
  return error.message;
}
