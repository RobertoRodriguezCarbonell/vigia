import { randomUUID } from "node:crypto";
import { type Database, schema } from "@vigia/db";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Notification, OutgoingNotification, SendOptions } from "./adapter";
import { adapterFor, channelsOfMonitor, type Executor, openConfig, UUID } from "./channels";
import { FALLBACK_LOCALE, testNotification } from "./texts";

const MINUTE_MS = 60_000;
/**
 * How long to wait after each failed attempt before the next one. One more
 * attempt than there are waits: when the last one fails, the delivery is
 * given up on.
 */
const RETRY_DELAYS_MS = [1 * MINUTE_MS, 5 * MINUTE_MS, 30 * MINUTE_MS, 120 * MINUTE_MS];
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/** A delivery whose tick died is picked up again after this long. */
const CLAIM_MS = 2 * MINUTE_MS;
/** The most deliveries one tick takes on; the rest wait for the next tick. */
const MAX_DELIVERIES_PER_TICK = 50;
/** How many deliveries are sent at the same time. */
const DELIVERY_CONCURRENCY = 10;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ERROR_LENGTH = 500;

export type Delivery = {
  id: string;
  channelId: string;
  /** Null once the monitor is deleted. */
  monitorId: string | null;
  notification: Notification;
  status: schema.DeliveryStatus;
  /** How many times sending was tried. */
  attempts: number;
  nextAttemptAt: Date;
  /** Why the last attempt failed, or null if none has. */
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
};

export type DeliverOptions = {
  /** Injected so tests control time. */
  now?: Date;
  /** How long each channel gets to accept a notification. */
  timeoutMs?: number;
};

export type DeliverySummary = {
  /** Notifications that arrived in this pass. */
  delivered: number;
  /** Attempts that failed in this pass, whether or not they will be retried. */
  failed: number;
};

/**
 * Queues a notification for every channel attached to its monitor. Nothing is
 * sent here: call it inside the transaction that records the state change, so
 * a notification exists exactly when the change does.
 */
export async function enqueueNotifications(
  db: Executor,
  notification: Notification,
  options: { now?: Date } = {},
): Promise<void> {
  const now = options.now ?? new Date();
  const channelIds = await channelsOfMonitor(db, notification.monitor.id);
  if (channelIds.length === 0) return;
  await db.insert(schema.notificationDeliveries).values(
    channelIds.map((channelId) => ({
      channelId,
      monitorId: notification.monitor.id,
      notification,
      nextAttemptAt: now,
      createdAt: now,
    })),
  );
}

/**
 * Sends the notifications that are due: new ones, and failed ones whose wait
 * is over. A failed one is tried again later, waiting longer each time, until
 * the attempts run out. Safe to run from several places at once.
 */
export async function deliverDueNotifications(
  db: Database,
  options: DeliverOptions = {},
): Promise<DeliverySummary> {
  const now = options.now ?? new Date();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const summary: DeliverySummary = { delivered: 0, failed: 0 };

  const claimed = await claimDueDeliveries(db, now);
  if (claimed.length === 0) return summary;
  const locale = await readLocale(db);
  const channels = await db
    .select()
    .from(schema.notificationChannels)
    .where(
      inArray(schema.notificationChannels.id, [...new Set(claimed.map((row) => row.channelId))]),
    );

  const queue = [...claimed];
  const lanes = Array.from({ length: Math.min(DELIVERY_CONCURRENCY, queue.length) }, async () => {
    for (let delivery = queue.shift(); delivery !== undefined; delivery = queue.shift()) {
      const channel = channels.find((candidate) => candidate.id === delivery?.channelId);
      // Deleted between the claim and now: its deliveries went with it.
      if (!channel) continue;
      try {
        await send(channel, { id: delivery.id, ...delivery.notification }, { timeoutMs, locale });
      } catch (error) {
        await recordFailure(db, delivery, reasonOf(error), now);
        summary.failed += 1;
        continue;
      }
      await db
        .update(schema.notificationDeliveries)
        .set({ status: "delivered", deliveredAt: now, lastError: null })
        .where(eq(schema.notificationDeliveries.id, delivery.id));
      summary.delivered += 1;
    }
  });
  await Promise.all(lanes);
  return summary;
}

type ClaimedDelivery = typeof schema.notificationDeliveries.$inferSelect;
type StoredChannel = typeof schema.notificationChannels.$inferSelect;

/** Hands a notification to the adapter of its channel. Throws, saying why, when it does not go out. */
async function send(
  channel: StoredChannel,
  notification: OutgoingNotification,
  options: SendOptions,
): Promise<void> {
  const config = openConfig(channel);
  if (config === null) {
    throw new Error(
      "The settings of this channel cannot be read. Set VIGIA_SECRET to the value they were saved with, or delete the channel and add it again.",
    );
  }
  await adapterFor(channel.type).send(config, notification, options);
}

/** The language of the installation, for what is written to people. */
async function readLocale(db: Database): Promise<schema.InstanceLocale> {
  const [row] = await db
    .select({ defaultLocale: schema.settings.defaultLocale })
    .from(schema.settings)
    .limit(1);
  return row?.defaultLocale ?? FALLBACK_LOCALE;
}

const reasonOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_LENGTH);

export type TestResult =
  | { ok: true }
  | { ok: false; reason: "notFound" }
  | {
      ok: false;
      reason: "failed" /** What the other side, or the network, said. */;
      error: string;
    };

/**
 * Sends a made-up notification through one channel, now, so the user knows
 * whether it works before relying on it. It is tried once, and how it went is
 * kept with the other deliveries.
 */
export async function sendTestNotification(
  db: Database,
  channelId: string,
  options: DeliverOptions = {},
): Promise<TestResult> {
  const now = options.now ?? new Date();
  if (!UUID.test(channelId)) return { ok: false, reason: "notFound" };
  const [channel] = await db
    .select()
    .from(schema.notificationChannels)
    .where(eq(schema.notificationChannels.id, channelId));
  if (!channel) return { ok: false, reason: "notFound" };

  const locale = await readLocale(db);
  const id = randomUUID();
  const notification = testNotification(locale, now);
  let error: string | null = null;
  try {
    await send(
      channel,
      { id, ...notification },
      { timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, locale },
    );
  } catch (failure) {
    error = reasonOf(failure);
  }

  // Stored already settled, so no tick ever picks it up to send it again.
  await db
    .insert(schema.notificationDeliveries)
    .values({
      id,
      channelId,
      monitorId: null,
      notification,
      status: error === null ? "delivered" : "failed",
      attempts: 1,
      nextAttemptAt: now,
      lastError: error,
      createdAt: now,
      deliveredAt: error === null ? now : null,
    })
    // The channel was deleted while the test was on its way: nothing to keep it under.
    .catch((failure) => {
      if (!isForeignKeyViolation(failure)) throw failure;
    });
  return error === null ? { ok: true } : { ok: false, reason: "failed", error };
}

function isForeignKeyViolation(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if ("code" in cause && cause.code === "23503") return true;
  }
  return false;
}

/**
 * Takes the deliveries that are due and, in the same statement, counts the
 * attempt and pushes the next one into the future. Overlapping ticks never
 * send the same delivery, and one whose tick dies is tried again later.
 */
async function claimDueDeliveries(db: Database, now: Date): Promise<ClaimedDelivery[]> {
  const due = db
    .select({ id: schema.notificationDeliveries.id })
    .from(schema.notificationDeliveries)
    .where(
      and(
        eq(schema.notificationDeliveries.status, "pending"),
        lte(schema.notificationDeliveries.nextAttemptAt, now),
      ),
    )
    .orderBy(asc(schema.notificationDeliveries.nextAttemptAt))
    .limit(MAX_DELIVERIES_PER_TICK)
    .for("update", { skipLocked: true });

  return db
    .update(schema.notificationDeliveries)
    .set({
      attempts: sql`${schema.notificationDeliveries.attempts} + 1`,
      nextAttemptAt: new Date(now.getTime() + CLAIM_MS),
    })
    .where(inArray(schema.notificationDeliveries.id, due))
    .returning();
}

async function recordFailure(
  db: Database,
  delivery: ClaimedDelivery,
  lastError: string,
  now: Date,
): Promise<void> {
  const delay = RETRY_DELAYS_MS[delivery.attempts - 1];
  const outcome =
    delivery.attempts >= MAX_ATTEMPTS || delay === undefined
      ? { status: "failed" as const, lastError }
      : { nextAttemptAt: new Date(now.getTime() + delay), lastError };
  await db
    .update(schema.notificationDeliveries)
    .set(outcome)
    .where(eq(schema.notificationDeliveries.id, delivery.id));
}

/** Every delivery, oldest first. */
export async function listDeliveries(db: Database): Promise<Delivery[]> {
  return db
    .select()
    .from(schema.notificationDeliveries)
    .orderBy(asc(schema.notificationDeliveries.createdAt), asc(schema.notificationDeliveries.id));
}

export type RecentDelivery = Delivery & {
  /** The name of the channel it went, or is going, through. */
  channelName: string;
};

const DEFAULT_RECENT_DELIVERIES = 50;

/** The latest deliveries, newest first, so the user sees whether notifications are arriving. */
export async function listRecentDeliveries(
  db: Database,
  options: { limit?: number } = {},
): Promise<RecentDelivery[]> {
  const rows = await db
    .select({
      delivery: schema.notificationDeliveries,
      channelName: schema.notificationChannels.name,
    })
    .from(schema.notificationDeliveries)
    .innerJoin(
      schema.notificationChannels,
      eq(schema.notificationChannels.id, schema.notificationDeliveries.channelId),
    )
    .orderBy(desc(schema.notificationDeliveries.createdAt), desc(schema.notificationDeliveries.id))
    .limit(options.limit ?? DEFAULT_RECENT_DELIVERIES);
  return rows.map((row) => ({ ...row.delivery, channelName: row.channelName }));
}
