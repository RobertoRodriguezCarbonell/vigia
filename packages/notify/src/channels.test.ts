import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  attachChannels,
  createChannel,
  deleteChannel,
  listChannels,
  setChannelMonitors,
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
        config: { url: "https://hooks.example.com/vigia" },
        monitorIds: [shop],
      },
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

  it("deletes a channel", async () => {
    const shop = await monitor("Shop");
    const id = await webhook({ monitorIds: [shop] });

    await deleteChannel(testDb.db, id);

    expect(await listChannels(testDb.db)).toEqual([]);
  });
});
