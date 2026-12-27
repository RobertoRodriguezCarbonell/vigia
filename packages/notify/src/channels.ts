import { type Database, schema } from "@vigia/db";
import { asc, eq, inArray } from "drizzle-orm";
import type { ChannelAdapter } from "./adapter";
import { webhookAdapter } from "./webhook";

/** The database, or a transaction on it. */
export type Executor = Pick<Database, "insert" | "update" | "select" | "delete">;

/** One adapter per kind of channel. A new kind of channel is a new entry here. */
export const adapters: Record<schema.ChannelType, ChannelAdapter<schema.WebhookChannelConfig>> = {
  webhook: webhookAdapter,
};

export const MAX_CHANNEL_NAME_LENGTH = 100;

export type ChannelInput = {
  type: schema.ChannelType;
  /** Defaults to something that tells the channel apart, such as the host of a webhook. */
  name?: string;
  /** The settings of this kind of channel, as the user typed them. */
  config: Record<string, string | undefined>;
  /** The monitors the channel hears about. Ones that do not exist are ignored. */
  monitorIds?: string[];
};

export type CreateChannelResult =
  | { ok: true; id: string }
  | {
      ok: false /** `name`, or the settings of the channel that cannot be used. */;
      invalid: string[];
    };

export type Channel = {
  id: string;
  name: string;
  type: schema.ChannelType;
  config: schema.WebhookChannelConfig;
  /** The monitors it hears about. */
  monitorIds: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids come from forms: anything that is not an id is dropped before it reaches the database. */
const onlyIds = (ids: string[]) => [...new Set(ids.filter((id) => UUID.test(id)))];

/** Creates a channel and attaches it to the chosen monitors. */
export async function createChannel(
  db: Database,
  input: ChannelInput,
  options: { now?: Date } = {},
): Promise<CreateChannelResult> {
  const now = options.now ?? new Date();
  const read = adapters[input.type].readConfig(input.config);
  const name = input.name?.trim() || (read.ok ? read.defaultName : "");

  const invalid = read.ok ? [] : [...read.invalid];
  if (name.length > MAX_CHANNEL_NAME_LENGTH) invalid.unshift("name");
  if (!read.ok || invalid.length > 0) return { ok: false, invalid };

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(schema.notificationChannels)
      .values({ name, type: input.type, config: read.config, createdAt: now })
      .returning({ id: schema.notificationChannels.id });
    const id = (created as { id: string }).id;
    await attachMonitors(tx, id, input.monitorIds ?? []);
    return { ok: true, id };
  });
}

/** Every channel with the monitors it hears about, oldest first. */
export async function listChannels(db: Database): Promise<Channel[]> {
  const [channels, links] = await Promise.all([
    db
      .select()
      .from(schema.notificationChannels)
      .orderBy(asc(schema.notificationChannels.createdAt), asc(schema.notificationChannels.id)),
    db.select().from(schema.monitorChannels).orderBy(asc(schema.monitorChannels.monitorId)),
  ]);
  return channels.map((channel) => ({
    id: channel.id,
    name: channel.name,
    type: channel.type,
    config: channel.config,
    monitorIds: links.filter((link) => link.channelId === channel.id).map((link) => link.monitorId),
  }));
}

/** Deletes a channel, and with it what it was still due to send. */
export async function deleteChannel(db: Database, channelId: string): Promise<void> {
  if (!UUID.test(channelId)) return;
  await db.delete(schema.notificationChannels).where(eq(schema.notificationChannels.id, channelId));
}

/** Replaces the monitors a channel hears about. Ones that do not exist are ignored. */
export async function setChannelMonitors(
  db: Database,
  channelId: string,
  monitorIds: string[],
): Promise<void> {
  if (!UUID.test(channelId)) return;
  await db.transaction(async (tx) => {
    await tx.delete(schema.monitorChannels).where(eq(schema.monitorChannels.channelId, channelId));
    await attachMonitors(tx, channelId, monitorIds);
  });
}

/** Makes these channels hear about a monitor, on top of the ones that already do. */
export async function attachChannels(
  db: Executor,
  monitorId: string,
  channelIds: string[],
): Promise<void> {
  const ids = onlyIds(channelIds);
  if (ids.length === 0) return;
  // Reading the ids back from the table drops the channels that do not exist.
  const existing = await db
    .select({ id: schema.notificationChannels.id })
    .from(schema.notificationChannels)
    .where(inArray(schema.notificationChannels.id, ids));
  if (existing.length === 0) return;
  await db
    .insert(schema.monitorChannels)
    .values(existing.map((channel) => ({ monitorId, channelId: channel.id })))
    .onConflictDoNothing();
}

async function attachMonitors(db: Executor, channelId: string, monitorIds: string[]) {
  const ids = onlyIds(monitorIds);
  if (ids.length === 0) return;
  const existing = await db
    .select({ id: schema.monitors.id })
    .from(schema.monitors)
    .where(inArray(schema.monitors.id, ids));
  if (existing.length === 0) return;
  await db
    .insert(schema.monitorChannels)
    .values(existing.map((monitor) => ({ monitorId: monitor.id, channelId })))
    .onConflictDoNothing();
}

/** The channels that hear about a monitor. */
export async function channelsOfMonitor(db: Executor, monitorId: string): Promise<string[]> {
  const rows = await db
    .select({ channelId: schema.monitorChannels.channelId })
    .from(schema.monitorChannels)
    .where(eq(schema.monitorChannels.monitorId, monitorId));
  return rows.map((row) => row.channelId);
}
