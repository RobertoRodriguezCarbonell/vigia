import { type Database, schema } from "@vigia/db";
import { enqueueNotifications } from "@vigia/notify";
import { eq } from "drizzle-orm";
import { addressOf } from "./check";
import { closeOpenIncident, openIncident } from "./incidents";
import type { CheckVerdict } from "./judge";

/**
 * What to tell the channels about a change of state, if anything. Only
 * changes are announced, never a check that confirms what was already known,
 * and a first check that finds the monitor up is not news.
 */
function eventFor(
  previous: schema.MonitorStatus,
  next: schema.CheckStatus,
): schema.NotificationEvent | null {
  if (next === previous) return null;
  if (next === "down" || next === "degraded") return next;
  return previous === "down" || previous === "degraded" ? "recovered" : null;
}

/**
 * Saves the result and moves the monitor to its new state. Going down opens an
 * incident; any other result closes the one that was open. A change of state
 * queues its notifications in the same transaction, so there is one exactly
 * when there is a change.
 */
export async function storeVerdict(
  db: Database,
  monitorId: string,
  verdict: CheckVerdict,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    // Locked, so the state this result is compared with cannot change underneath.
    const [monitor] = await tx
      .select()
      .from(schema.monitors)
      .where(eq(schema.monitors.id, monitorId))
      .for("update");
    // Paused (or deleted) while the check was running: the result is no longer wanted.
    if (!monitor || monitor.status === "paused") return;
    await applyVerdict(tx, monitor, verdict, now);
  });
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * The work of `storeVerdict`, for whoever already holds the monitor's row
 * locked in a transaction of its own.
 */
export async function applyVerdict(
  tx: Transaction,
  monitor: typeof schema.monitors.$inferSelect,
  verdict: CheckVerdict,
  now: Date,
): Promise<void> {
  const monitorId = monitor.id;
  {
    await tx
      .update(schema.monitors)
      .set({
        status: verdict.status,
        lastCheckedAt: now,
        lastLatencyMs: verdict.latencyMs,
        lastMessage: verdict.message,
      })
      .where(eq(schema.monitors.id, monitorId));

    await tx.insert(schema.checkResults).values({ monitorId, ...verdict, checkedAt: now });
    if (verdict.status === "down") {
      await openIncident(tx, monitorId, verdict.message, now);
    } else {
      await closeOpenIncident(tx, monitorId, now);
    }

    const event = eventFor(monitor.status, verdict.status);
    if (event) {
      await enqueueNotifications(
        tx,
        {
          event,
          monitor: {
            id: monitor.id,
            name: monitor.name,
            type: monitor.type,
            url: addressOf(monitor),
          },
          status: verdict.status,
          previousStatus: monitor.status,
          message: verdict.message,
          occurredAt: now.toISOString(),
        },
        { now },
      );
    }
  }
}
