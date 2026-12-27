import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { OutgoingNotification } from "./adapter";
import { type FakeReceiver, startFakeReceiver } from "./testing";
import { webhookAdapter } from "./webhook";

const notification: OutgoingNotification = {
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
  occurredAt: "2026-12-25T10:00:00.000Z",
};

describe("the webhook channel", () => {
  let receiver: FakeReceiver;

  beforeAll(async () => {
    receiver = await startFakeReceiver();
  });

  beforeEach(() => receiver.reset());

  afterAll(async () => {
    await receiver.close();
  });

  const send = (url: string, timeoutMs = 5000) =>
    webhookAdapter.send({ url }, notification, { timeoutMs, locale: "en" });

  it("posts the notification as JSON", async () => {
    await send(receiver.url);

    expect(receiver.calls).toHaveLength(1);
    const [call] = receiver.calls;
    expect(call?.method).toBe("POST");
    expect(call?.path).toBe("/hook");
    expect(call?.headers["content-type"]).toBe("application/json");
    expect(call?.headers["user-agent"]).toBe("Vigia");
    expect(call?.body).toEqual({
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
      occurredAt: "2026-12-25T10:00:00.000Z",
    });
  });

  it("counts any 2xx answer as delivered", async () => {
    receiver.answerWith(204);

    await expect(send(receiver.url)).resolves.toBeUndefined();
  });

  it("fails when the receiver answers with an error", async () => {
    receiver.answerWith(500);

    await expect(send(receiver.url)).rejects.toThrow("HTTP 500");
  });

  it("fails on a redirect instead of following it", async () => {
    receiver.answerWith(302);

    await expect(send(receiver.url)).rejects.toThrow("HTTP 302");
    expect(receiver.calls).toHaveLength(1);
  });

  it("fails when the receiver does not answer in time", async () => {
    receiver.answerWith("hang");

    await expect(send(receiver.url, 200)).rejects.toThrow("No answer within 200 ms");
  });

  it("fails when nothing is listening", async () => {
    await expect(send(receiver.closedUrl)).rejects.toThrow();
  });

  describe("its settings", () => {
    it("accepts an http or https address", () => {
      expect(webhookAdapter.readConfig({ url: " https://example.com/hooks/vigia " })).toEqual({
        ok: true,
        config: { url: "https://example.com/hooks/vigia" },
        defaultName: "example.com",
      });
      expect(webhookAdapter.readConfig({ url: "http://10.0.0.5:8080/in" }).ok).toBe(true);
    });

    it.each([
      ["nothing", ""],
      ["a word", "example"],
      ["another protocol", "ftp://example.com/hook"],
      ["an address longer than 2000 characters", `https://example.com/${"a".repeat(2000)}`],
      // It could not be sent anyway, and the address is shown and kept in errors.
      ["an address with a username and password", "https://vigia:hunter2@example.com/hook"],
      ["an address with only a username", "https://token@example.com/hook"],
    ])("refuses %s", (_what, url) => {
      expect(webhookAdapter.readConfig({ url })).toEqual({ ok: false, invalid: ["url"] });
    });
  });
});
