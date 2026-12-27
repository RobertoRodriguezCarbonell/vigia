import { randomBytes } from "node:crypto";
import { type Database, schema } from "@vigia/db";
import { eq } from "drizzle-orm";
import { targetOf } from "./check";
import { applyVerdict } from "./verdicts";

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
/** Calls closer together than this are one piece of news, not several. */
const MIN_GAP_MS = 10_000;

/** A new address for a heartbeat monitor: 192 random bits, so it cannot be guessed. */
export function newHeartbeatToken(): string {
  return randomBytes(24).toString("base64url");
}

type MonitorRow = typeof schema.monitors.$inferSelect;

/** How long after a call the next one stops being on time: the period plus the grace time. */
function windowMs(monitor: MonitorRow): number {
  const target = targetOf(monitor);
  const graceSeconds = target.type === "heartbeat" ? target.config.graceSeconds : 0;
  return (monitor.intervalSeconds + graceSeconds) * 1000;
}

/**
 * `recorded` when the call counted. `paused` when the monitor is not being
 * watched, so the call changes nothing. `unknown` when no heartbeat monitor
 * has that token.
 */
export type HeartbeatResult = "recorded" | "paused" | "unknown";

/**
 * Takes a call to a heartbeat address. The monitor is up from this moment,
 * without waiting for a tick: an open incident is closed and the recovery is
 * queued for the channels. The next call is expected within the period plus
 * the grace time.
 */
export async function recordHeartbeat(
  db: Database,
  token: string,
  options: { now?: Date } = {},
): Promise<HeartbeatResult> {
  // One that cannot be a token matches nothing, and is not worth asking the database about.
  if (!TOKEN.test(token)) return "unknown";
  const now = options.now ?? new Date();

  return db.transaction(async (tx) => {
    // Locked, so a tick deciding it is late at this very moment waits for the call.
    const [monitor] = await tx
      .select()
      .from(schema.monitors)
      .where(eq(schema.monitors.heartbeatToken, token))
      .for("update");
    if (monitor?.type !== "heartbeat") return "unknown";
    if (monitor.status === "paused") return "paused";

    await tx
      .update(schema.monitors)
      .set({ lastHeartbeatAt: now, nextCheckAt: new Date(now.getTime() + windowMs(monitor)) })
      .where(eq(schema.monitors.id, monitor.id));

    // A job that calls in a loop does not fill the history: the first call said it all.
    const justHeard =
      monitor.status === "up" &&
      monitor.lastHeartbeatAt !== null &&
      now.getTime() - monitor.lastHeartbeatAt.getTime() < MIN_GAP_MS;
    if (!justHeard) {
      await applyVerdict(
        tx,
        monitor,
        { status: "up", latencyMs: null, message: "Heartbeat received" },
        now,
      );
    }
    return "recorded";
  });
}

/**
 * Decides whether a heartbeat monitor the tick has claimed is late, and marks
 * it down if so: no call has arrived within the period plus the grace time.
 * Returns whether it was. A call that arrived in the meantime wins, and the
 * monitor is left to be looked at again when that call's time runs out.
 */
export async function judgeHeartbeat(db: Database, monitorId: string, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [monitor] = await tx
      .select()
      .from(schema.monitors)
      .where(eq(schema.monitors.id, monitorId))
      .for("update");
    if (!monitor || monitor.status === "paused" || monitor.type !== "heartbeat") return false;

    const last = monitor.lastHeartbeatAt;
    const onTimeUntil = last && new Date(last.getTime() + windowMs(monitor));
    if (onTimeUntil && onTimeUntil > now) {
      await tx
        .update(schema.monitors)
        .set({ nextCheckAt: onTimeUntil })
        .where(eq(schema.monitors.id, monitorId));
      return false;
    }

    const message = last
      ? `No heartbeat since ${last.toISOString()}`
      : "No heartbeat has arrived yet";
    await applyVerdict(tx, monitor, { status: "down", latencyMs: null, message }, now);
    return true;
  });
}

/** When a heartbeat monitor that starts being watched now stops being on time. */
export function firstHeartbeatDue(
  monitor: { intervalSeconds: number; config: schema.HeartbeatMonitorConfig },
  now: Date,
): Date {
  return new Date(now.getTime() + (monitor.intervalSeconds + monitor.config.graceSeconds) * 1000);
}
