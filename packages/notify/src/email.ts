import { createTransport } from "nodemailer";
import type { ChannelAdapter } from "./adapter";
import { describeNotification } from "./texts";

/** How the connection to the mail server is protected. */
export type EmailSecurity = "tls" | "starttls" | "none";

export type EmailChannelConfig = {
  host: string;
  port: number;
  security: EmailSecurity;
  /** Null when the server asks for no login. */
  username: string | null;
  password: string | null;
  /** The address the emails come from. */
  from: string;
  /** Who gets them. */
  to: string[];
};

export const MAX_EMAIL_RECIPIENTS = 20;
const MAX_HOST_LENGTH = 255;
const MAX_ADDRESS_LENGTH = 254;
const MAX_CREDENTIAL_LENGTH = 500;
const SECURITIES: readonly string[] = ["tls", "starttls", "none"] satisfies EmailSecurity[];
// Deliberately loose: the mail server has the last word on what an address is.
const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+$/;
const isAddress = (text: string) => text.length <= MAX_ADDRESS_LENGTH && ADDRESS.test(text);

/**
 * Email through any SMTP server. One email goes to all the recipients of the
 * channel, in the language of the installation. Delivered means the server
 * took the email, not that it reached an inbox.
 */
export const emailAdapter: ChannelAdapter<EmailChannelConfig> = {
  readConfig(input) {
    const invalid: string[] = [];
    const host = input.host?.trim() ?? "";
    if (host === "" || host.length > MAX_HOST_LENGTH || /[\s/@]/.test(host)) invalid.push("host");

    const portText = input.port?.trim() ?? "";
    const port = Number(portText);
    if (!/^\d{1,5}$/.test(portText) || port < 1 || port > 65_535) invalid.push("port");

    const security = input.security ?? "";
    if (!SECURITIES.includes(security)) invalid.push("security");

    // A password may start or end with a space, so it is kept as typed.
    const username = input.username?.trim() ?? "";
    const password = input.password ?? "";
    if (username.length > MAX_CREDENTIAL_LENGTH || (username === "" && password !== "")) {
      invalid.push("username");
    }
    if (password.length > MAX_CREDENTIAL_LENGTH || (password === "" && username !== "")) {
      invalid.push("password");
    }

    const from = input.from?.trim() ?? "";
    if (!isAddress(from)) invalid.push("from");

    const to = [...new Set((input.to ?? "").split(/[\s,;]+/).filter(Boolean))];
    if (to.length === 0 || to.length > MAX_EMAIL_RECIPIENTS || !to.every(isAddress)) {
      invalid.push("to");
    }

    if (invalid.length > 0) return { ok: false, invalid };
    return {
      ok: true,
      config: {
        host,
        port,
        security: security as EmailSecurity,
        username: username || null,
        password: password || null,
        from,
        to,
      },
      defaultName: to.length === 1 ? (to[0] as string) : `${to[0]} +${to.length - 1}`,
    };
  },

  describe: (config) => `${config.to.join(", ")} · ${config.host}:${config.port}`,

  async send(config, notification, { timeoutMs, locale }) {
    const transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.security === "tls",
      // STARTTLS or nothing: never fall back to sending the password in the clear.
      requireTLS: config.security === "starttls",
      ignoreTLS: config.security === "none",
      auth:
        config.username !== null && config.password !== null
          ? { user: config.username, pass: config.password }
          : undefined,
      connectionTimeout: timeoutMs,
      greetingTimeout: timeoutMs,
      socketTimeout: timeoutMs,
    });
    // Those three only limit how long the server may stay silent. This one
    // limits the whole send, so a server that keeps answering slowly cannot
    // hold up the notifications behind this one.
    const deadline = AbortSignal.timeout(timeoutMs);
    const { headline, body } = describeNotification(notification, locale);
    try {
      await transport.sendMail({
        from: { name: "Vigía", address: config.from },
        to: config.to,
        subject: `[Vigía] ${headline}`,
        text: body,
        // The same on every retry, so a mailbox can tell a repeat from a new email.
        messageId: `<${notification.id}@vigia>`,
        signal: deadline,
      });
    } catch (error) {
      if (deadline.aborted) throw new Error(`No answer within ${timeoutMs} ms`);
      throw error;
    } finally {
      transport.close();
    }
  },
};
