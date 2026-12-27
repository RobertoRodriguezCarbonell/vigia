import { type Database, schema } from "@vigia/db";
import { asc, eq, inArray } from "drizzle-orm";
import type { ChannelAdapter } from "./adapter";
import { type DiscordChannelConfig, discordAdapter } from "./discord";
import { type EmailChannelConfig, emailAdapter } from "./email";
import { open, seal } from "./secrets";
import { type SlackChannelConfig, slackAdapter } from "./slack";
import { type TelegramChannelConfig, telegramAdapter } from "./telegram";
import { type WebhookChannelConfig, webhookAdapter } from "./webhook";

/** The database, or a transaction on it. */
export type Executor = Pick<Database, "insert" | "update" | "select" | "delete">;

type ChannelConfigs = {
  webhook: WebhookChannelConfig;
  email: EmailChannelConfig;
  discord: DiscordChannelConfig;
  slack: SlackChannelConfig;
  telegram: TelegramChannelConfig;
};

/** One adapter per kind of channel. A new kind of channel is a new entry here. */
const adapters: { [Type in schema.ChannelType]: ChannelAdapter<ChannelConfigs[Type]> } = {
  webhook: webhookAdapter,
  email: emailAdapter,
  discord: discordAdapter,
  slack: slackAdapter,
  telegram: telegramAdapter,
};

export const CHANNEL_TYPES = Object.keys(adapters) as schema.ChannelType[];

/**
 * The adapter of a kind of channel, for code that handles any kind. Its
 * settings are opaque here: they come from `readConfig` or from `openConfig`.
 */
export const adapterFor = (type: schema.ChannelType) => adapters[type] as ChannelAdapter<unknown>;

/** The stored settings of a channel, or null when they cannot be read with this VIGIA_SECRET. */
export const openConfig = (channel: { config: string }): unknown => open(channel.config);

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
  /**
   * Where it sends, in a line that is safe to show. Null when its settings
   * cannot be read: VIGIA_SECRET is not the one they were saved with.
   */
  destination: string | null;
  /** The monitors it hears about. */
  monitorIds: string[];
};

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids come from forms: anything that is not an id is dropped before it reaches the database. */
const onlyIds = (ids: string[]) => [...new Set(ids.filter((id) => UUID.test(id)))];

/** Creates a channel and attaches it to the chosen monitors. */
export async function createChannel(
  db: Database,
  input: ChannelInput,
  options: { now?: Date } = {},
): Promise<CreateChannelResult> {
  const now = options.now ?? new Date();
  const read = adapterFor(input.type).readConfig(input.config);
  const name = input.name?.trim() || (read.ok ? read.defaultName : "");

  const invalid = read.ok ? [] : [...read.invalid];
  if (name.length > MAX_CHANNEL_NAME_LENGTH) invalid.unshift("name");
  if (!read.ok || invalid.length > 0) return { ok: false, invalid };
  const config = seal(read.config);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(schema.notificationChannels)
      .values({ name, type: input.type, config, createdAt: now })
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
  return channels.map((channel) => {
    const config = openConfig(channel);
    return {
      id: channel.id,
      name: channel.name,
      type: channel.type,
      destination: config === null ? null : adapterFor(channel.type).describe(config),
      monitorIds: links
        .filter((link) => link.channelId === channel.id)
        .map((link) => link.monitorId),
    };
  });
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

/** Replaces the channels that hear about a monitor. Ones that do not exist are ignored. */
export async function setMonitorChannels(
  db: Database,
  monitorId: string,
  channelIds: string[],
): Promise<void> {
  if (!UUID.test(monitorId)) return;
  await db.transaction(async (tx) => {
    // Locked, so the monitor cannot be deleted halfway and leave the insert without one.
    const [monitor] = await tx
      .select({ id: schema.monitors.id })
      .from(schema.monitors)
      .where(eq(schema.monitors.id, monitorId))
      .for("update");
    if (!monitor) return;
    await tx.delete(schema.monitorChannels).where(eq(schema.monitorChannels.monitorId, monitorId));
    await attachChannels(tx, monitorId, channelIds);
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
