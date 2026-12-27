import { describe, expect, it } from "vitest";
import { readChannelForm, readChannelValues, readIds } from "./form-data";

describe("reading the new channel form", () => {
  it("reads a webhook: the name, the address and the monitors that were ticked", () => {
    const data = new FormData();
    data.set("type", "webhook");
    data.set("name", " On-call ");
    data.set("url", "https://hooks.example.com/vigia");
    data.append("monitorIds", "monitor-1");
    data.append("monitorIds", "monitor-2");

    expect(readChannelForm(data)).toEqual({
      type: "webhook",
      name: " On-call ",
      config: { url: "https://hooks.example.com/vigia" },
      monitorIds: ["monitor-1", "monitor-2"],
    });
  });

  it("reads an email channel with the settings of its mail server", () => {
    const data = new FormData();
    data.set("type", "email");
    data.set("name", "");
    data.set("host", "smtp.example.com");
    data.set("port", "587");
    data.set("security", "starttls");
    data.set("username", "vigia");
    data.set("password", " hunter2 ");
    data.set("from", "vigia@example.com");
    data.set("to", "ana@example.com");

    expect(readChannelForm(data)).toEqual({
      type: "email",
      name: "",
      config: {
        host: "smtp.example.com",
        port: "587",
        security: "starttls",
        username: "vigia",
        password: " hunter2 ",
        from: "vigia@example.com",
        to: "ana@example.com",
      },
      monitorIds: [],
    });
  });

  it("treats missing fields as empty, and an unknown kind of channel as email", () => {
    const data = new FormData();
    data.set("type", "pigeon");

    expect(readChannelForm(data)).toEqual({
      type: "email",
      name: "",
      config: { host: "", port: "", security: "", username: "", password: "", from: "", to: "" },
      monitorIds: [],
    });
  });

  it("keeps what was typed to show it again, except the password", () => {
    const data = new FormData();
    data.set("type", "email");
    data.set("host", "smtp.example.com");
    data.set("password", "hunter2");

    const values = readChannelValues(data);

    expect(values).toMatchObject({ type: "email", host: "smtp.example.com", url: "" });
    expect(JSON.stringify(values)).not.toContain("hunter2");
  });

  it("reads a Discord, a Slack and a Telegram channel with their own settings", () => {
    const discord = new FormData();
    discord.set("type", "discord");
    discord.set("webhookUrl", "https://discord.com/api/webhooks/123/abc");
    discord.set("url", "https://stale.example.com");
    const slack = new FormData();
    slack.set("type", "slack");
    slack.set("webhookUrl", "https://hooks.slack.com/services/T0/B0/xyz");
    const telegram = new FormData();
    telegram.set("type", "telegram");
    telegram.set("name", "On-call");
    telegram.set("botToken", "123456789:token");
    telegram.set("chatId", "-100123");

    expect(readChannelForm(discord)).toEqual({
      type: "discord",
      name: "",
      config: { webhookUrl: "https://discord.com/api/webhooks/123/abc" },
      monitorIds: [],
    });
    expect(readChannelForm(slack).config).toEqual({
      webhookUrl: "https://hooks.slack.com/services/T0/B0/xyz",
    });
    expect(readChannelForm(telegram)).toEqual({
      type: "telegram",
      name: "On-call",
      config: { botToken: "123456789:token", chatId: "-100123" },
      monitorIds: [],
    });
  });

  it("does not hand back what works as a password: a webhook's address, a bot's token", () => {
    const discord = new FormData();
    discord.set("type", "discord");
    discord.set("name", "Alerts");
    discord.set("webhookUrl", "https://discord.com/api/webhooks/123/secret-part");
    const telegram = new FormData();
    telegram.set("type", "telegram");
    telegram.set("botToken", "123456789:secret-part");
    telegram.set("chatId", "-100123");

    expect(readChannelValues(discord)).toMatchObject({ type: "discord", name: "Alerts" });
    expect(readChannelValues(telegram)).toMatchObject({ type: "telegram", chatId: "-100123" });
    for (const data of [discord, telegram]) {
      expect(JSON.stringify(readChannelValues(data))).not.toContain("secret-part");
    }
  });

  it("ignores anything that is not text among the ticked boxes", () => {
    const data = new FormData();
    data.append("monitorIds", "monitor-1");
    data.append("monitorIds", new Blob(["x"]));

    expect(readIds(data, "monitorIds")).toEqual(["monitor-1"]);
  });
});
