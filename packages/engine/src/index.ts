import { type Database, schema } from "@vigia/db";
import { asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { type CheckOutcome, type CheckRunner, runHttpCheck } from "./http";

export type { CheckOutcome, CheckRequest, CheckRunner } from "./http";
export * from "./monitors";
export * from "./settings";

/** What triggered a tick. Only the long-running worker exists so far. */
export type TickSource = "worker";

export type TickOptions = {
  source: TickSource;
  /** Injected so tests control time. */
  now?: Date;
  /** Injected so tests control the network. */
  runCheck?: CheckRunner;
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

type ClaimedMonitor = typeof schema.monitors.$inferSelect;

/**
 * Runs one pass of the engine: records that it ran, then checks every monitor
 * that is due. Safe to run from several places at once.
 */
export async function runTick(db: Database, options: TickOptions): Promise<TickSummary> {
  const now = options.now ?? new Date();
  const runCheck = options.runCheck ?? runHttpCheck;

  await db.insert(schema.ticks).values({ source: options.source, ranAt: now });

  const claimed = await claimDueMonitors(db, now);
  await inParallel(claimed, CHECK_CONCURRENCY, async (monitor) => {
    const outcome = await runSafely(runCheck, monitor);
    await storeOutcome(db, monitor.id, outcome, now);
  });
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
    .where(lte(schema.monitors.nextCheckAt, now))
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

async function storeOutcome(
  db: Database,
  monitorId: string,
  outcome: CheckOutcome,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(schema.checkResults).values({ monitorId, ...outcome, checkedAt: now });
    await tx
      .update(schema.monitors)
      .set({
        status: outcome.status,
        lastCheckedAt: now,
        lastLatencyMs: outcome.latencyMs,
        lastMessage: outcome.message,
      })
      .where(eq(schema.monitors.id, monitorId));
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
