import { type Database, schema } from "@vigia/db";
import { deliverDueNotifications, enqueueNotifications } from "@vigia/notify";
import { and, asc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { type CheckOutcome, type CheckRunner, runHttpCheck } from "./http";
import { closeOpenIncident, openIncident } from "./incidents";
import { runDueMaintenance } from "./maintenance";

export * from "./cadence";
export type { CheckOutcome, CheckRequest, CheckRunner } from "./http";
export { type Incident, listIncidents } from "./incidents";
export * from "./monitors";
export * from "./settings";
export * from "./uptime";

/**
 * What triggered a tick: the long-running worker, the scheduled function of a
 * serverless deployment, or a call to the tick endpoint from outside.
 */
export type TickSource = "worker" | "schedule" | "external";

export type TickOptions = {
  source: TickSource;
  /**
   * How long the checks of this tick may take, for a caller that is cut off
   * after a while. Left out, the tick takes as long as it needs.
   */
  budgetMs?: number;
  /** Injected so tests control time. */
  now?: Date;
  /** Injected so tests control the network. */
  runCheck?: CheckRunner;
  /** Injected so tests do not sleep between retries. */
  wait?: (ms: number) => Promise<void>;
  /** Injected so tests control how much of the budget has been used. */
  elapsedMs?: () => number;
};

export type TickSummary = {
  /** How many checks this tick ran to the end. */
  checked: number;
  /** How many checks ran out of time before they could be retried, and were left for the next tick. */
  postponed: number;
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
 *
 * With a time budget, the tick only starts what it can finish: a monitor is
 * taken when its timeout fits in the time left, and a failed check that cannot
 * be retried in time is left undecided for the next tick. Running short never
 * calls a monitor down.
 */
export async function runTick(db: Database, options: TickOptions): Promise<TickSummary> {
  const now = options.now ?? new Date();
  const runCheck = options.runCheck ?? runHttpCheck;
  const wait = options.wait ?? sleep;
  const startedAt = performance.now();
  const elapsedMs = options.elapsedMs ?? (() => performance.now() - startedAt);
  const { budgetMs } = options;
  const timeLeftMs = () =>
    budgetMs === undefined ? Number.POSITIVE_INFINITY : budgetMs - elapsedMs();

  await db.insert(schema.ticks).values({ source: options.source, ranAt: now });

  const summary: TickSummary = { checked: 0, postponed: 0 };
  let taken = 0;
  let exhausted = false;
  // One claim at a time, so a tick with nothing due asks the database only once.
  const takeNext = inTurns(async () => {
    if (exhausted || taken >= MAX_CHECKS_PER_TICK) return null;
    const monitor = await claimDueMonitor(db, now, timeLeftMs());
    if (monitor) taken++;
    else exhausted = true;
    return monitor;
  });

  const lanes = Array.from({ length: CHECK_CONCURRENCY }, async () => {
    for (let monitor = await takeNext(); monitor; monitor = await takeNext()) {
      const outcome = await checkWithRetries(runCheck, wait, timeLeftMs, monitor);
      if (outcome) {
        await storeVerdict(db, monitor.id, judge(monitor, outcome, now), now);
        summary.checked++;
      } else {
        await makeDueAgain(db, monitor.id, now);
        summary.postponed++;
      }
    }
  });
  await Promise.all(lanes);

  // After the checks, so a change found by this tick is announced by this tick.
  await deliverDueNotifications(db, { now });
  // Last, so a cleanup that fails holds back neither checks nor notifications.
  await runDueMaintenance(db, now);
  return summary;
}

/**
 * Takes the monitor that has been due the longest and, in the same statement,
 * schedules its next check. Overlapping ticks never get the same monitor: a
 * row another tick is claiming is locked and skipped, and once claimed it is
 * no longer due. A monitor whose timeout does not fit in the time left is not
 * taken: its check could not be waited for.
 */
async function claimDueMonitor(
  db: Database,
  now: Date,
  timeLeftMs: number,
): Promise<ClaimedMonitor | null> {
  const fits = Number.isFinite(timeLeftMs)
    ? lte(schema.monitors.timeoutSeconds, Math.floor(timeLeftMs / 1000))
    : undefined;
  const due = db
    .select({ id: schema.monitors.id })
    .from(schema.monitors)
    .where(and(lte(schema.monitors.nextCheckAt, now), ne(schema.monitors.status, "paused"), fits))
    .orderBy(asc(schema.monitors.nextCheckAt))
    .limit(1)
    .for("update", { skipLocked: true });

  const [claimed] = await db
    .update(schema.monitors)
    .set({
      nextCheckAt: sql`${now.toISOString()}::timestamptz + make_interval(secs => ${schema.monitors.intervalSeconds})`,
    })
    .where(inArray(schema.monitors.id, due))
    .returning();
  return claimed ?? null;
}

/** Gives back a monitor whose check was not finished, so the next tick takes it first. */
async function makeDueAgain(db: Database, monitorId: string, now: Date): Promise<void> {
  await db
    .update(schema.monitors)
    .set({ nextCheckAt: now })
    .where(eq(schema.monitors.id, monitorId));
}

/** Makes an async function run one call at a time, in the order the calls were made. */
function inTurns<T>(work: () => Promise<T>): () => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return () => {
    const turn = last.then(work);
    last = turn.catch(() => undefined);
    return turn;
  };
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

/**
 * Tries a failed check again, a few seconds apart, and settles on the first
 * one that answers well. Null when a retry is due but the wait and the
 * monitor's timeout no longer fit in the time left: the check is undecided.
 */
async function checkWithRetries(
  runCheck: CheckRunner,
  wait: (ms: number) => Promise<void>,
  timeLeftMs: () => number,
  monitor: ClaimedMonitor,
): Promise<CheckOutcome | null> {
  let outcome = await runSafely(runCheck, monitor);
  for (let retry = 0; retry < monitor.retries && outcome.status === "down"; retry++) {
    if (timeLeftMs() < RETRY_DELAY_MS + monitor.timeoutSeconds * 1000) return null;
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
