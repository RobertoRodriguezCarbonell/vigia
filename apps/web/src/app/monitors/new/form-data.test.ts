import { DNS_RECORD_TYPES } from "@vigia/engine";
import { describe, expect, it } from "vitest";
import { dnsRecordTypes, readFormValues, readMonitorForm } from "./form-data";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe("reading the new monitor form", () => {
  it("reads every field the user filled in", () => {
    const input = readMonitorForm(
      form({
        name: "Shop",
        url: "https://example.com",
        intervalSeconds: "45",
        timeoutSeconds: "5",
        acceptedStatusCodes: "200, 204",
        expectedText: "Add to cart",
        retries: "0",
        slowThresholdMs: "1500",
        certExpiryDays: "30",
      }),
    );

    expect(input).toEqual({
      name: "Shop",
      url: "https://example.com",
      intervalSeconds: 45,
      timeoutSeconds: 5,
      acceptedStatusCodes: "200, 204",
      expectedText: "Add to cart",
      retries: 0,
      slowThresholdMs: 1500,
      certExpiryDays: 30,
    });
  });

  it("leaves blank fields out so the defaults apply", () => {
    const input = readMonitorForm(
      form({ url: "https://example.com", intervalSeconds: " ", timeoutSeconds: "" }),
    );

    expect(input).toEqual({ url: "https://example.com" });
  });

  it("keeps a number that is not a number, so it is reported as invalid", () => {
    const input = readMonitorForm(form({ url: "https://example.com", intervalSeconds: "soon" }));

    expect(input.intervalSeconds).toBeNaN();
  });

  it("reads the channels that were ticked", () => {
    const data = form({ url: "https://example.com" });
    data.append("channelIds", "channel-1");
    data.append("channelIds", "channel-2");

    expect(readMonitorForm(data)).toEqual({
      url: "https://example.com",
      channelIds: ["channel-1", "channel-2"],
    });
  });

  it("treats a missing URL as empty", () => {
    expect(readMonitorForm(form({}))).toEqual({ url: "" });
  });

  describe("for a TCP monitor", () => {
    it("reads the host and the port, with what every monitor has", () => {
      const input = readMonitorForm(
        form({
          type: "tcp",
          host: "db.example.com",
          port: "5432",
          name: "Database",
          intervalSeconds: "45",
          timeoutSeconds: "5",
          retries: "0",
          slowThresholdMs: "250",
        }),
      );

      expect(input).toEqual({
        type: "tcp",
        host: "db.example.com",
        port: 5432,
        name: "Database",
        intervalSeconds: 45,
        timeoutSeconds: 5,
        retries: 0,
        slowThresholdMs: 250,
      });
    });

    it("leaves out what only an HTTP monitor has, even if the form sends it", () => {
      const input = readMonitorForm(
        form({
          type: "tcp",
          host: "db.example.com",
          port: "5432",
          url: "https://example.com",
          acceptedStatusCodes: "200-299",
          certExpiryDays: "14",
        }),
      );

      expect(input).toEqual({ type: "tcp", host: "db.example.com", port: 5432 });
    });

    it("keeps a missing host or port, so they are reported as invalid", () => {
      const input = readMonitorForm(form({ type: "tcp", port: " " }));

      expect(input).toMatchObject({ type: "tcp", host: "" });
      expect("port" in input && input.port).toBeNaN();
    });
  });

  describe("for a Postgres or a Redis monitor", () => {
    it("reads the connection string, with what every monitor has", () => {
      const input = readMonitorForm(
        form({
          type: "postgres",
          connectionString: " postgres://shop:secret@db.example.com/shop ",
          name: "Database",
          timeoutSeconds: "5",
        }),
      );

      expect(input).toEqual({
        type: "postgres",
        connectionString: "postgres://shop:secret@db.example.com/shop",
        name: "Database",
        timeoutSeconds: 5,
      });
    });

    it("does not hand the connection string back to be shown again", () => {
      const data = form({
        type: "postgres",
        connectionString: "postgres://shop:secret@db.example.com/shop",
        name: "Database",
      });

      expect(readFormValues(data)).toEqual({ name: "Database" });
      expect(JSON.stringify(readFormValues(data))).not.toContain("secret");
    });

    it("leaves a blank connection string out, so the saved one can stay", () => {
      const input = readMonitorForm(
        form({ type: "redis", connectionString: " ", url: "https://example.com", port: "6379" }),
      );

      expect(input).toEqual({ type: "redis" });
    });
  });

  describe("for a heartbeat monitor", () => {
    it("reads the name, how often a call is expected and how late it may be", () => {
      const input = readMonitorForm(
        form({ type: "heartbeat", name: "Backup", intervalSeconds: "3600", graceSeconds: "300" }),
      );

      expect(input).toEqual({
        type: "heartbeat",
        name: "Backup",
        intervalSeconds: 3600,
        graceSeconds: 300,
      });
    });

    it("leaves out what a monitor that waits to be called does not have", () => {
      const input = readMonitorForm(
        form({
          type: "heartbeat",
          name: "Backup",
          timeoutSeconds: "10",
          retries: "2",
          slowThresholdMs: "500",
          url: "https://example.com",
        }),
      );

      expect(input).toEqual({ type: "heartbeat", name: "Backup" });
    });
  });

  describe("for a DNS monitor", () => {
    it("reads the question and the expected value, with what every monitor has", () => {
      const input = readMonitorForm(
        form({
          type: "dns",
          hostname: " example.com ",
          recordType: "MX",
          expectedValue: "10 mail.example.com",
          retries: "1",
        }),
      );

      expect(input).toEqual({
        type: "dns",
        hostname: "example.com",
        recordType: "MX",
        expectedValue: "10 mail.example.com",
        retries: 1,
      });
    });

    it("keeps a missing domain or value, so they are reported as invalid", () => {
      expect(readMonitorForm(form({ type: "dns" }))).toEqual({
        type: "dns",
        hostname: "",
        expectedValue: "",
      });
    });

    it("offers the record types the engine knows", () => {
      expect(dnsRecordTypes).toEqual(DNS_RECORD_TYPES);
    });
  });

  it("says the address is inside a private network only when that is ticked", () => {
    const ticked = readMonitorForm(form({ url: "https://intranet.example", allowPrivate: "on" }));
    const unticked = readMonitorForm(form({ url: "https://example.com", allowPrivate: "" }));
    const elsewhere = readMonitorForm(
      form({ type: "tcp", host: "db.example.com", port: "5432", allowPrivate: "on" }),
    );

    expect(ticked).toEqual({ url: "https://intranet.example", allowPrivate: true });
    expect(unticked).toEqual({ url: "https://example.com" });
    expect(elsewhere).toEqual({ type: "tcp", host: "db.example.com", port: 5432 });
  });

  describe("for a monitor that signs in", () => {
    it("reads the username trimmed and the password as it was typed", () => {
      const input = readMonitorForm(
        form({ url: "https://example.com", username: " ana ", password: " s3cret word " }),
      );

      expect(input).toEqual({
        url: "https://example.com",
        username: "ana",
        password: " s3cret word ",
      });
    });

    it("leaves a blank password out, so the saved one can stay", () => {
      const input = readMonitorForm(
        form({ url: "https://example.com", username: "ana", password: "" }),
      );

      expect(input).toEqual({ url: "https://example.com", username: "ana" });
    });

    it("does not hand the password back to be shown again", () => {
      const data = form({ url: "https://example.com", username: "ana", password: "s3cret-word" });

      expect(readFormValues(data)).toEqual({ url: "https://example.com", username: "ana" });
    });

    it("has no login to read for the other types", () => {
      const input = readMonitorForm(
        form({ type: "tcp", host: "db.example.com", port: "5432", username: "ana", password: "x" }),
      );

      expect(input).toEqual({ type: "tcp", host: "db.example.com", port: 5432 });
    });
  });

  it("reads a type it does not know as HTTP", () => {
    expect(readMonitorForm(form({ type: "smoke-signals", url: "https://example.com" }))).toEqual({
      url: "https://example.com",
    });
  });
});
