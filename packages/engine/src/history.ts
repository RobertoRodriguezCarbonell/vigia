import { type Database, schema } from "@vigia/db";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { startOfUtcDay } from "./maintenance";
import { type Check, isMonitorId } from "./monitors";

const QUARTER_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const QUARTERS_IN_A_DAY = 96;
const DAYS_IN_THE_LONG_RANGE = 30;

/** The latest checks of a monitor, newest first. */
export async function listLatestChecks(
  db: Database,
  monitorId: string,
  limit: number,
): Promise<Check[]> {
  if (!isMonitorId(monitorId)) return [];
  return db
    .select({
      status: schema.checkResults.status,
      latencyMs: schema.checkResults.latencyMs,
      message: schema.checkResults.message,
      checkedAt: schema.checkResults.checkedAt,
    })
    .from(schema.checkResults)
    .where(eq(schema.checkResults.monitorId, monitorId))
    .orderBy(desc(schema.checkResults.checkedAt), desc(schema.checkResults.id))
    .limit(limit);
}

/** The stretches response times are given over: the last day in quarters of an hour, or the last 30 days by day. */
export const responseTimeRanges = ["24h", "30d"] as const;
export type ResponseTimeRange = (typeof responseTimeRanges)[number];

/** How a monitor answered during one stretch of time. */
export type ResponseTimePoint = {
  /** When the stretch starts. */
  from: Date;
  checks: number;
  /** The checks that found the monitor down. */
  failures: number;
  /**
   * The average response time of the checks that got an answer. Null when
   * none did, or when nothing was checked (engine stopped, monitor paused):
   * that time is no data, not a fast or a slow answer.
   */
  avgMs: number | null;
};

type Tally = Omit<ResponseTimePoint, "from">;
const NOTHING: Tally = { checks: 0, failures: 0, avgMs: null };

/**
 * A monitor's response times, oldest first, with one point per stretch
 * whether or not anything was checked in it. The last 24 hours come from the
 * check results. The last 30 days are whole UTC days: the finished ones from
 * the daily aggregates, which outlive the results, and today from its results.
 */
export async function listResponseTimes(
  db: Database,
  monitorId: string,
  options: { range: ResponseTimeRange; now?: Date },
): Promise<ResponseTimePoint[]> {
  if (!isMonitorId(monitorId)) return [];
  const now = options.now ?? new Date();
  return options.range === "24h" ? byQuarter(db, monitorId, now) : byDay(db, monitorId, now);
}

const { checkResults, dailyAggregates } = schema;
const tallyColumns = {
  checks: sql<number>`count(*)::integer`,
  failures: sql<number>`(count(*) filter (where ${checkResults.status} = 'down'))::integer`,
  avgMs: sql<
    number | null
  >`round(avg(${checkResults.latencyMs}) filter (where ${checkResults.status} <> 'down'))::integer`,
};

async function byQuarter(db: Database, monitorId: string, now: Date): Promise<ResponseTimePoint[]> {
  const current = Math.floor(now.getTime() / QUARTER_MS);
  const first = current - (QUARTERS_IN_A_DAY - 1);
  // The length is written into the query, not passed to it: as a parameter, the
  // column and the grouping would not be the same expression to Postgres.
  const seconds = sql.raw(String(QUARTER_MS / 1000));
  const quarter = sql<number>`floor(extract(epoch from ${checkResults.checkedAt}) / ${seconds})::integer`;

  const rows = await db
    .select({ quarter, ...tallyColumns })
    .from(checkResults)
    .where(
      and(
        eq(checkResults.monitorId, monitorId),
        gte(checkResults.checkedAt, new Date(first * QUARTER_MS)),
      ),
    )
    .groupBy(quarter);
  const found = new Map(rows.map(({ quarter: index, ...tally }) => [index, tally]));

  return Array.from({ length: QUARTERS_IN_A_DAY }, (_, offset) => ({
    from: new Date((first + offset) * QUARTER_MS),
    ...(found.get(first + offset) ?? NOTHING),
  }));
}

async function byDay(db: Database, monitorId: string, now: Date): Promise<ResponseTimePoint[]> {
  const today = startOfUtcDay(now);
  const first = new Date(today.getTime() - (DAYS_IN_THE_LONG_RANGE - 1) * DAY_MS);
  const dayOf = (date: Date) => date.toISOString().slice(0, 10);

  const [finished, [todaySoFar]] = await Promise.all([
    db
      .select({
        day: dailyAggregates.day,
        checks: dailyAggregates.checks,
        failures: dailyAggregates.failures,
        avgMs: dailyAggregates.latencyAvgMs,
      })
      .from(dailyAggregates)
      .where(and(eq(dailyAggregates.monitorId, monitorId), gte(dailyAggregates.day, dayOf(first)))),
    db
      .select(tallyColumns)
      .from(checkResults)
      .where(and(eq(checkResults.monitorId, monitorId), gte(checkResults.checkedAt, today))),
  ]);
  const found = new Map<string, Tally>(finished.map(({ day, ...tally }) => [day, tally]));
  // Today's results win: its aggregate, if there is one already, is not final.
  if (todaySoFar && todaySoFar.checks > 0) found.set(dayOf(today), todaySoFar);

  return Array.from({ length: DAYS_IN_THE_LONG_RANGE }, (_, offset) => {
    const from = new Date(first.getTime() + offset * DAY_MS);
    return { from, ...(found.get(dayOf(from)) ?? NOTHING) };
  });
}
