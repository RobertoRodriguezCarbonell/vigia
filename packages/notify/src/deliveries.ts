import { type Database, schema } from "@vigia/db";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Notification } from "./adapter";
import { adapters, channelsOfMonitor, type Executor } from "./channels";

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
        await adapters[channel.type].send(
          channel.config,
          { id: delivery.id, ...delivery.notification },
          { timeoutMs },
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await recordFailure(db, delivery, reason, now);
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
  reason: string,
  now: Date,
): Promise<void> {
  const lastError = reason.slice(0, MAX_ERROR_LENGTH);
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
