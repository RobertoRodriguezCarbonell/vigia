import { type AddressInfo, createServer } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { OutgoingNotification } from "./adapter";
import { type EmailChannelConfig, emailAdapter } from "./email";
import { type FakeMailbox, startFakeMailbox } from "./testing-mailbox";

const down: OutgoingNotification = {
  id: "0b0e4c0e-6a57-4f0b-9d5c-0d8f4f2f8a11",
  event: "down",
  monitor: {
    id: "7c1f3f5e-2f6b-4d53-8a51-3a1d1c9f0e22",
    name: "Shop",
    type: "http",
    url: "https://example.com/",
  },
  status: "down",
  previousStatus: "up",
  message: "HTTP 503",
  occurredAt: "2026-12-25T10:00:30.000Z",
};

describe("the email channel", () => {
  let mailbox: FakeMailbox;

  beforeAll(async () => {
    mailbox = await startFakeMailbox();
  });

  beforeEach(() => mailbox.reset());

  afterAll(async () => {
    await mailbox.close();
  });

  const config = (changes: Partial<EmailChannelConfig> = {}): EmailChannelConfig => ({
    host: mailbox.host,
    port: mailbox.port,
    security: "none",
    username: null,
    password: null,
    from: "vigia@example.com",
    to: ["ana@example.com"],
    ...changes,
  });

  const send = (
    changes: Partial<EmailChannelConfig> = {},
    notification: OutgoingNotification = down,
    locale: "en" | "es" = "en",
  ) => emailAdapter.send(config(changes), notification, { timeoutMs: 5000, locale });

  it("emails every recipient what happened to the monitor", async () => {
    await send({ to: ["ana@example.com", "luis@example.com"] });

    expect(mailbox.mails).toHaveLength(1);
    const [mail] = mailbox.mails;
    expect(mail?.from).toBe("vigia@example.com");
    expect(mail?.to).toEqual(["ana@example.com", "luis@example.com"]);
    expect(mail?.subject).toBe("[Vigía] Shop is down");
    expect(mail?.text).toContain("Shop is down.");
    expect(mail?.text).toContain("Address: https://example.com/");
    expect(mail?.text).toContain("Detail: HTTP 503");
    // The exact wording between date and time is up to the ICU data of this Node.
    expect(mail?.text).toMatch(/When: December 25, 2026.+10:00:30.+UTC/);
  });

  it("writes the email in Spanish when that is the language of the installation", async () => {
    await send({}, down, "es");

    const [mail] = mailbox.mails;
    expect(mail?.subject).toBe("[Vigía] Shop ha caído");
    expect(mail?.text).toContain("Shop ha caído.");
    expect(mail?.text).toContain("Dirección: https://example.com/");
    expect(mail?.text).toContain("Detalle: HTTP 503");
    expect(mail?.text).toMatch(/Cuándo: 25 de diciembre de 2026.+10:00:30.+UTC/);
  });

  it.each([
    ["degraded", "en", "[Vigía] Shop is degraded"],
    ["recovered", "en", "[Vigía] Shop has recovered"],
    ["degraded", "es", "[Vigía] Shop está degradado"],
    ["recovered", "es", "[Vigía] Shop se ha recuperado"],
  ] as const)("says %s in %s", async (event, locale, subject) => {
    await send({}, { ...down, event }, locale);

    expect(mailbox.mails[0]?.subject).toBe(subject);
  });

  it("says a test is a test, without inventing an outage", async () => {
    await send({}, { ...down, event: "test", message: "This is a test." });

    const [mail] = mailbox.mails;
    expect(mail?.subject).toBe("[Vigía] Test notification");
    expect(mail?.text).toContain("This is a test.");
    expect(mail?.text).not.toContain("Shop");
  });

  it("signs in when the channel has a username and password", async () => {
    mailbox.requireLogin("vigia", "hunter2-hunter2");

    await send({ username: "vigia", password: "hunter2-hunter2" });

    expect(mailbox.mails[0]?.login).toEqual({ username: "vigia", password: "hunter2-hunter2" });
  });

  it("fails, saying why, when the server refuses the password", async () => {
    mailbox.requireLogin("vigia", "hunter2-hunter2");

    await expect(send({ username: "vigia", password: "wrong" })).rejects.toThrow(
      /Invalid username or password/,
    );
    expect(mailbox.mails).toHaveLength(0);
  });

  it("fails when nothing answers at that address", async () => {
    await expect(send({ port: mailbox.closedPort })).rejects.toThrow(/ECONNREFUSED/);
  });

  it("gives up when the whole send takes too long, even if the server keeps talking", async () => {
    // Answers the greeting and the hello, then never finishes its next answer,
    // sending a line of it often enough to never look idle.
    let hungUp = false;
    const slow = createServer((socket) => {
      let drip: ReturnType<typeof setInterval> | undefined;
      socket.on("error", () => {});
      socket.on("close", () => {
        clearInterval(drip);
        hungUp = true;
      });
      socket.write("220 slow.example ESMTP\r\n");
      socket.on("data", (data) => {
        if (/^(EHLO|HELO)/i.test(data.toString())) socket.write("250 slow.example\r\n");
        else drip ??= setInterval(() => socket.write("250-still thinking\r\n"), 20);
      });
    });
    await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const { port } = slow.address() as AddressInfo;

    try {
      const started = Date.now();
      await expect(
        emailAdapter.send(config({ port }), down, { timeoutMs: 300, locale: "en" }),
      ).rejects.toThrow("No answer within 300 ms");
      expect(Date.now() - started).toBeLessThan(2000);
      await expect.poll(() => hungUp).toBe(true);
    } finally {
      await new Promise((resolve) => slow.close(resolve));
    }
  });

  it("gives a retry the same Message-ID, so it can be told apart from a new email", async () => {
    await send();
    await send();

    expect(mailbox.mails.map((mail) => mail.messageId)).toEqual([
      "<0b0e4c0e-6a57-4f0b-9d5c-0d8f4f2f8a11@vigia>",
      "<0b0e4c0e-6a57-4f0b-9d5c-0d8f4f2f8a11@vigia>",
    ]);
  });
});

describe("the settings of an email channel", () => {
  const typed = {
    host: " smtp.example.com ",
    port: "587",
    security: "starttls",
    username: "vigia",
    password: "hunter2-hunter2",
    from: "vigia@example.com",
    to: "ana@example.com, luis@example.com",
  };

  it("reads what the user typed", () => {
    expect(emailAdapter.readConfig(typed)).toEqual({
      ok: true,
      config: {
        host: "smtp.example.com",
        port: 587,
        security: "starttls",
        username: "vigia",
        password: "hunter2-hunter2",
        from: "vigia@example.com",
        to: ["ana@example.com", "luis@example.com"],
      },
      defaultName: "ana@example.com +1",
    });
  });

  it("needs no username or password", () => {
    const read = emailAdapter.readConfig({ ...typed, username: "", password: "" });

    expect(read.ok && [read.config.username, read.config.password]).toEqual([null, null]);
  });

  it("names the channel after its only recipient", () => {
    const read = emailAdapter.readConfig({ ...typed, to: "ana@example.com" });

    expect(read.ok && read.defaultName).toBe("ana@example.com");
  });

  it.each([
    ["host", ""],
    ["host", "smtp example"],
    ["port", "0"],
    ["port", "70000"],
    ["port", "25.5"],
    ["security", "magic"],
    ["from", "not-an-address"],
    ["to", ""],
    ["to", "ana@example.com, nope"],
    ["to", Array.from({ length: 21 }, (_, i) => `a${i}@example.com`).join(",")],
  ])("refuses %s when it is %j", (field, value) => {
    expect(emailAdapter.readConfig({ ...typed, [field]: value })).toEqual({
      ok: false,
      invalid: [field],
    });
  });

  it("refuses a username without a password, and a password without a username", () => {
    expect(emailAdapter.readConfig({ ...typed, password: "" })).toEqual({
      ok: false,
      invalid: ["password"],
    });
    expect(emailAdapter.readConfig({ ...typed, username: "" })).toEqual({
      ok: false,
      invalid: ["username"],
    });
  });

  it("describes where it sends without showing the password", () => {
    const read = emailAdapter.readConfig(typed);

    expect(read.ok && emailAdapter.describe(read.config)).toBe(
      "ana@example.com, luis@example.com · smtp.example.com:587",
    );
  });
});
