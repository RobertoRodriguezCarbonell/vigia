import { type Database, schema } from "@vigia/db";
import { deliverDueNotifications, enqueueNotifications } from "@vigia/notify";
import { and, asc, desc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { type CheckOutcome, type CheckRunner, runHttpCheck } from "./http";
import { closeOpenIncident, openIncident } from "./incidents";
import { runDueMaintenance } from "./maintenance";

export type { CheckOutcome, CheckRequest, CheckRunner } from "./http";
export { type Incident, listIncidents } from "./incidents";
export * from "./monitors";
export * from "./settings";
export * from "./uptime";

/** What triggered a tick. Only the long-running worker exists so far. */
export type TickSource = "worker";

export type TickOptions = {
  source: TickSource;
  /** Injected so tests control time. */
  now?: Date;
  /** Injected so tests control the network. */
  runCheck?: CheckRunner;
  /** Injected so tests do not sleep between retries. */
  wait?: (ms: number) => Promise<void>;
};

export type TickSummary = {
  /** How many checks this tick ran. */
  checked: number;
};

export type EngineStatus = {
  /** When the engine last ran, or null if it never has. */
  lastTickAt: Date | null;
};

/** The most monitors one tick takes on; the rest wait for the next tick. */
const MAX_CHECKS_PER_TICK = 50;
/** How many checks run at the same time. */
const CHECK_CONCURRENCY = 10;
/** How long a failed check waits before it is tried again. */
const RETRY_DELAY_MS = 3_000;
const DAY_MS = 24 * 60 * 60 * 1000;

type ClaimedMonitor = typeof schema.monitors.$inferSelect;

/** What a check concluded once the monitor's thresholds were applied. */
type CheckVerdict = {
  status: schema.CheckStatus;
  latencyMs: number | null;
  message: string;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs one pass of the engine: records that it ran, checks every monitor that
 * is due, then sends the notifications that are waiting. A failed check is
 * retried before the monitor counts as down, so an outage is confirmed within
 * a single tick. Now and then it also adds up the finished days and deletes
 * old results. Safe to run from several places at once.
 */
export async function runTick(db: Database, options: TickOptions): Promise<TickSummary> {
  const now = options.now ?? new Date();
  const runCheck = options.runCheck ?? runHttpCheck;
  const wait = options.wait ?? sleep;

  await db.insert(schema.ticks).values({ source: options.source, ranAt: now });

  const claimed = await claimDueMonitors(db, now);
  await inParallel(claimed, CHECK_CONCURRENCY, async (monitor) => {
    const outcome = await checkWithRetries(runCheck, wait, monitor);
    await storeVerdict(db, monitor.id, judge(monitor, outcome, now), now);
  });
  // After the checks, so a change found by this tick is announced by this tick.
  await deliverDueNotifications(db, { now });
  // Last, so a cleanup that fails holds back neither checks nor notifications.
  await runDueMaintenance(db, now);
  return { checked: claimed.length };
}

/**
 * Takes the monitors that are due and, in the same statement, schedules their
 * next check. Overlapping ticks never get the same monitor: rows another tick
 * is claiming are locked and skipped, and once claimed they are no longer due.
 */
async function claimDueMonitors(db: Database, now: Date): Promise<ClaimedMonitor[]> {
  const due = db
    .select({ id: schema.monitors.id })
    .from(schema.monitors)
    .where(and(lte(schema.monitors.nextCheckAt, now), ne(schema.monitors.status, "paused")))
    .orderBy(asc(schema.monitors.nextCheckAt))
    .limit(MAX_CHECKS_PER_TICK)
    .for("update", { skipLocked: true });

  return db
    .update(schema.monitors)
    .set({
      nextCheckAt: sql`${now.toISOString()}::timestamptz + make_interval(secs => ${schema.monitors.intervalSeconds})`,
    })
    .where(inArray(schema.monitors.id, due))
    .returning();
}

/** A check that throws is a failed check, not a failed tick. */
async function runSafely(runCheck: CheckRunner, monitor: ClaimedMonitor): Promise<CheckOutcome> {
  try {
    return await runCheck({
      type: monitor.type,
      url: monitor.config.url,
      timeoutMs: monitor.timeoutSeconds * 1000,
      acceptedStatusCodes: monitor.config.acceptedStatusCodes,
      expectedText: monitor.config.expectedText,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: "down", latencyMs: null, message };
  }
}

/** Tries a failed check again, a few seconds apart, and settles on the first one that answers well. */
async function checkWithRetries(
  runCheck: CheckRunner,
  wait: (ms: number) => Promise<void>,
  monitor: ClaimedMonitor,
): Promise<CheckOutcome> {
  let outcome = await runSafely(runCheck, monitor);
  for (let retry = 0; retry < monitor.retries && outcome.status === "down"; retry++) {
    await wait(RETRY_DELAY_MS);
    outcome = await runSafely(runCheck, monitor);
  }
  return outcome;
}

/** Applies the monitor's thresholds: a service that answers slowly, or whose certificate is about to expire, is degraded. */
function judge(monitor: ClaimedMonitor, outcome: CheckOutcome, now: Date): CheckVerdict {
  const { status, latencyMs, message } = outcome;
  if (status === "down") return { status, latencyMs, message };

  const warnings: string[] = [];
  if (
    monitor.slowThresholdMs !== null &&
    latencyMs !== null &&
    latencyMs > monitor.slowThresholdMs
  ) {
    warnings.push(`slower than ${monitor.slowThresholdMs} ms`);
  }
  if (outcome.certificateExpiresAt) {
    const msLeft = outcome.certificateExpiresAt.getTime() - now.getTime();
    if (msLeft <= monitor.certExpiryDays * DAY_MS) {
      const daysLeft = Math.floor(msLeft / DAY_MS);
      const when = daysLeft < 1 ? "less than a day" : daysLeft === 1 ? "1 day" : `${daysLeft} days`;
      warnings.push(`the certificate expires in ${when}`);
    }
  }
  if (warnings.length === 0) return { status: "up", latencyMs, message };
  return { status: "degraded", latencyMs, message: `${message}, but ${warnings.join(" and ")}` };
}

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
async function storeVerdict(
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
            url: monitor.config.url,
          },
          status: verdict.status,
          previousStatus: monitor.status,
          message: verdict.message,
          occurredAt: now.toISOString(),
        },
        { now },
      );
    }
  });
}

async function inParallel<T>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const lanes = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      await work(item);
    }
  });
  await Promise.all(lanes);
}

export async function getEngineStatus(db: Database): Promise<EngineStatus> {
  const [last] = await db
    .select({ ranAt: schema.ticks.ranAt })
    .from(schema.ticks)
    .orderBy(desc(schema.ticks.ranAt))
    .limit(1);
  return { lastTickAt: last?.ranAt ?? null };
}
