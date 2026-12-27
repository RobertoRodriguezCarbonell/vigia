import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";

// Kept apart from `testing.ts`: a mail server is slow to load, and only the
// tests of this package need one.

export type ReceivedMail = {
  /** The address on the envelope, which is what the server acts on. */
  from: string;
  to: string[];
  subject: string;
  text: string;
  messageId: string;
  /** What the sender signed in with, or null if it did not sign in. */
  login: { username: string; password: string } | null;
};

export type FakeMailbox = {
  host: string;
  port: number;
  /** A port nothing listens on. */
  closedPort: number;
  /** Every mail received so far, oldest first. */
  mails: ReceivedMail[];
  /** From now on, only this username and password may send. */
  requireLogin: (username: string, password: string) => void;
  /** Forgets the mails received and stops asking for a login. */
  reset: () => void;
  close: () => Promise<void>;
};

/** A real SMTP server on this machine that keeps what it is sent. No encryption. For tests only. */
export async function startFakeMailbox(): Promise<FakeMailbox> {
  const mails: ReceivedMail[] = [];
  let required: { username: string; password: string } | null = null;

  const server = new SMTPServer({
    disabledCommands: ["STARTTLS"],
    allowInsecureAuth: true,
    authOptional: true,
    logger: false,
    onAuth(auth, _session, callback) {
      if (
        required &&
        (auth.username !== required.username || auth.password !== required.password)
      ) {
        return callback(new Error("Invalid username or password"));
      }
      callback(null, { user: { username: auth.username ?? "", password: auth.password ?? "" } });
    },
    onMailFrom(_address, session, callback) {
      if (required && !session.user) return callback(new Error("Authentication required"));
      callback();
    },
    onData(stream, session, callback) {
      simpleParser(stream)
        .then((mail) => {
          mails.push({
            from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
            to: session.envelope.rcptTo.map((recipient) => recipient.address),
            subject: mail.subject ?? "",
            text: mail.text ?? "",
            messageId: mail.messageId ?? "",
            login: (session.user as ReceivedMail["login"] | undefined) ?? null,
          });
          callback();
        })
        .catch(callback);
    },
  });
  // A refused login surfaces here too; the sender already gets the answer.
  server.on("error", () => {});
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.server.address() as AddressInfo).port;

  const spare = createServer();
  await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
  const closedPort = (spare.address() as AddressInfo).port;
  await new Promise((resolve) => spare.close(resolve));

  return {
    host: "127.0.0.1",
    port,
    closedPort,
    mails,
    requireLogin: (username, password) => {
      required = { username, password };
    },
    reset: () => {
      mails.length = 0;
      required = null;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
