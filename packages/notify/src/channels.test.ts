import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachChannels,
  createChannel,
  deleteChannel,
  listChannels,
  setChannelMonitors,
  setMonitorChannels,
} from "./index";

const now = new Date("2026-12-25T10:00:00Z");

describe("notification channels", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.notificationChannels);
    await testDb.db.delete(schema.monitors);
  });

  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    await testDb.destroy();
  });

  async function monitor(name: string): Promise<string> {
    const [row] = await testDb.db
      .insert(schema.monitors)
      .values({
        name,
        type: "http",
        config: { url: "https://example.com/", acceptedStatusCodes: "200-299", expectedText: null },
        intervalSeconds: 60,
        timeoutSeconds: 10,
        nextCheckAt: now,
        createdAt: now,
      })
      .returning({ id: schema.monitors.id });
    return (row as { id: string }).id;
  }

  async function webhook(input: { name?: string; url?: string; monitorIds?: string[] } = {}) {
    const result = await createChannel(
      testDb.db,
      {
        type: "webhook",
        name: input.name,
        config: { url: input.url ?? "https://hooks.example.com/vigia" },
        monitorIds: input.monitorIds,
      },
      { now },
    );
    if (!result.ok) throw new Error(`Invalid channel: ${result.invalid.join(", ")}`);
    return result.id;
  }

  it("creates a webhook channel attached to the chosen monitors", async () => {
    const shop = await monitor("Shop");
    await monitor("Blog");

    const id = await webhook({ name: "On-call", monitorIds: [shop] });

    expect(await listChannels(testDb.db)).toEqual([
      {
        id,
        name: "On-call",
        type: "webhook",
        destination: "https://hooks.example.com/vigia",
        monitorIds: [shop],
      },
    ]);
  });

  const smtp = {
    host: "smtp.example.com",
    port: "587",
    security: "starttls",
    username: "vigia",
    password: "hunter2-hunter2",
    from: "vigia@example.com",
    to: "ana@example.com",
  };

  it("creates an email channel, and never lists its password", async () => {
    const result = await createChannel(testDb.db, { type: "email", config: smtp }, { now });

    const channels = await listChannels(testDb.db);
    expect(channels).toEqual([
      {
        id: result.ok && result.id,
        name: "ana@example.com",
        type: "email",
        destination: "ana@example.com · smtp.example.com:587",
        monitorIds: [],
      },
    ]);
    expect(JSON.stringify(channels)).not.toContain("hunter2");
  });

  it("says which settings of an email channel cannot be used", async () => {
    const result = await createChannel(testDb.db, {
      type: "email",
      config: { ...smtp, host: "", to: "nobody" },
    });

    expect(result).toEqual({ ok: false, invalid: ["host", "to"] });
  });

  it("stores the settings of a channel encrypted", async () => {
    await webhook({ url: "https://hooks.example.com/s3cret-token" });
    await createChannel(testDb.db, { type: "email", config: smtp }, { now });

    const rows = await testDb.db.select().from(schema.notificationChannels);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.config).not.toContain("s3cret-token");
      expect(row.config).not.toContain("hunter2");
      expect(row.config).not.toContain("example.com");
    }
  });

  it("lists a channel it can no longer read, without a destination", async () => {
    const id = await webhook({ name: "On-call" });
    vi.stubEnv("VIGIA_SECRET", "another-secret-of-at-least-32-characters");

    expect(await listChannels(testDb.db)).toEqual([
      { id, name: "On-call", type: "webhook", destination: null, monitorIds: [] },
    ]);
  });

  it("names a channel after its address when no name is given", async () => {
    await webhook({ name: "  " });

    const [channel] = await listChannels(testDb.db);
    expect(channel?.name).toBe("hooks.example.com");
  });

  it("refuses an address that is not a web address, and saves nothing", async () => {
    const result = await createChannel(testDb.db, {
      type: "webhook",
      config: { url: "not an address" },
    });

    expect(result).toEqual({ ok: false, invalid: ["url"] });
    expect(await listChannels(testDb.db)).toEqual([]);
  });

  it("refuses a name longer than 100 characters", async () => {
    const result = await createChannel(testDb.db, {
      type: "webhook",
      name: "n".repeat(101),
      config: { url: "https://hooks.example.com/vigia" },
    });

    expect(result).toEqual({ ok: false, invalid: ["name"] });
  });

  it("ignores monitors that do not exist", async () => {
    const shop = await monitor("Shop");

    await webhook({
      monitorIds: [shop, "5d0f6f0e-0000-4000-8000-000000000000", "not-an-id"],
    });

    const [channel] = await listChannels(testDb.db);
    expect(channel?.monitorIds).toEqual([shop]);
  });

  it("replaces the monitors a channel hears about", async () => {
    const shop = await monitor("Shop");
    const blog = await monitor("Blog");
    const id = await webhook({ monitorIds: [shop] });

    await setChannelMonitors(testDb.db, id, [blog]);

    const [channel] = await listChannels(testDb.db);
    expect(channel?.monitorIds).toEqual([blog]);
  });

  it("attaches channels to a monitor without touching the ones it had", async () => {
    const shop = await monitor("Shop");
    const first = await webhook({ name: "First", monitorIds: [shop] });
    const second = await webhook({ name: "Second" });

    await attachChannels(testDb.db, shop, [first, second, "not-an-id"]);

    const channels = await listChannels(testDb.db);
    expect(channels.map((channel) => [channel.name, channel.monitorIds]).sort()).toEqual([
      ["First", [shop]],
      ["Second", [shop]],
    ]);
  });

  it("replaces the channels a monitor notifies", async () => {
    const shop = await monitor("Shop");
    const blog = await monitor("Blog");
    const first = await webhook({ name: "First", monitorIds: [shop, blog] });
    const second = await webhook({ name: "Second" });

    await setMonitorChannels(testDb.db, shop, [second, "not-an-id"]);

    const channels = await listChannels(testDb.db);
    expect(Object.fromEntries(channels.map((channel) => [channel.id, channel.monitorIds]))).toEqual(
      { [first]: [blog], [second]: [shop] },
    );
  });

  it("deletes a channel", async () => {
    const shop = await monitor("Shop");
    const id = await webhook({ monitorIds: [shop] });

    await deleteChannel(testDb.db, id);

    expect(await listChannels(testDb.db)).toEqual([]);
  });
});
