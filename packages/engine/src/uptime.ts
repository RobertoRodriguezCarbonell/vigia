import { type Database, schema } from "@vigia/db";
import { and, gte, lt, sql } from "drizzle-orm";
import { startOfUtcDay } from "./maintenance";

/** The periods availability is given for, shortest first. */
export const uptimePeriods = ["24h", "7d", "30d", "90d"] as const;
export type UptimePeriod = (typeof uptimePeriods)[number];

export type Uptime = {
  /**
   * The share of checks, from 0 to 1, that did not find the monitor down, or
   * null when the period has no checks. Time without checks (engine stopped,
   * monitor paused) is in neither side of the share, and a degraded check
   * counts as available.
   */
  availability: Record<UptimePeriod, number | null>;
  /** Since when the monitor has been answering without an outage, or null when it is not answering now. */
  noOutageSince: Date | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** How many finished days each period reaches back, besides today. */
const periodDays = { "7d": 7, "30d": 30, "90d": 90 } as const;

type Tally = { checks: number; failures: number };

const share = ({ checks, failures }: Tally) => (checks === 0 ? null : (checks - failures) / checks);
const add = (a: Tally, b: Tally): Tally => ({
  checks: a.checks + b.checks,
  failures: a.failures + b.failures,
});

/**
 * The uptime figures of every monitor, by monitor id. The last 24 hours come
 * from the check results themselves. The longer periods are whole UTC days:
 * today so far from the results, and the days before from the daily
 * aggregates, which outlive the results.
 */
export async function listUptime(
  db: Database,
  options: { now?: Date } = {},
): Promise<Map<string, Uptime>> {
  const now = options.now ?? new Date();
  const today = startOfUtcDay(now);
  const dayAgo = sql`${new Date(now.getTime() - DAY_MS).toISOString()}::timestamptz`;
  const todayStart = sql`${today.toISOString()}::timestamptz`;
  const daysBefore = (days: number) =>
    new Date(today.getTime() - days * DAY_MS).toISOString().slice(0, 10);

  const { checkResults, dailyAggregates, incidents, monitors } = schema;
  const isDown = sql`${checkResults.status} = 'down'`;
  const inLastDay = sql`${checkResults.checkedAt} >= ${dayAgo}`;
  const isToday = sql`${checkResults.checkedAt} >= ${todayStart}`;
  const count = (condition: ReturnType<typeof sql>) =>
    sql<number>`(count(*) filter (where ${condition}))::integer`;
  const sumFrom = (
    column: typeof dailyAggregates.checks | typeof dailyAggregates.failures,
    days: number,
  ) =>
    sql<number>`coalesce(sum(${column}) filter (where ${dailyAggregates.day} >= ${daysBefore(days)}::date), 0)::integer`;

  const [monitorRows, recentRows, aggregateRows, incidentRows] = await Promise.all([
    db
      .select({ id: monitors.id, status: monitors.status, createdAt: monitors.createdAt })
      .from(monitors),
    db
      .select({
        monitorId: checkResults.monitorId,
        lastDayChecks: count(inLastDay),
        lastDayFailures: count(sql`${inLastDay} and ${isDown}`),
        todayChecks: count(isToday),
        todayFailures: count(sql`${isToday} and ${isDown}`),
      })
      .from(checkResults)
      // Today started less than 24 hours ago, so this covers both.
      .where(inLastDay)
      .groupBy(checkResults.monitorId),
    db
      .select({
        monitorId: dailyAggregates.monitorId,
        checks7d: sumFrom(dailyAggregates.checks, periodDays["7d"]),
        failures7d: sumFrom(dailyAggregates.failures, periodDays["7d"]),
        checks30d: sumFrom(dailyAggregates.checks, periodDays["30d"]),
        failures30d: sumFrom(dailyAggregates.failures, periodDays["30d"]),
        checks90d: sumFrom(dailyAggregates.checks, periodDays["90d"]),
        failures90d: sumFrom(dailyAggregates.failures, periodDays["90d"]),
      })
      .from(dailyAggregates)
      .where(
        and(
          gte(dailyAggregates.day, daysBefore(periodDays["90d"])),
          lt(dailyAggregates.day, daysBefore(0)),
        ),
      )
      .groupBy(dailyAggregates.monitorId),
    db
      .select({
        monitorId: incidents.monitorId,
        lastResolvedAt: sql<Date | null>`max(${incidents.resolvedAt})`.mapWith(
          incidents.resolvedAt,
        ),
      })
      .from(incidents)
      .groupBy(incidents.monitorId),
  ]);

  const recent = new Map(recentRows.map((row) => [row.monitorId, row]));
  const aggregates = new Map(aggregateRows.map((row) => [row.monitorId, row]));
  const lastResolved = new Map(incidentRows.map((row) => [row.monitorId, row.lastResolvedAt]));

  return new Map(
    monitorRows.map((monitor) => {
      const raw = recent.get(monitor.id);
      const past = aggregates.get(monitor.id);
      const todaySoFar: Tally = {
        checks: raw?.todayChecks ?? 0,
        failures: raw?.todayFailures ?? 0,
      };
      const answering = monitor.status === "up" || monitor.status === "degraded";
      const uptime: Uptime = {
        availability: {
          "24h": share({ checks: raw?.lastDayChecks ?? 0, failures: raw?.lastDayFailures ?? 0 }),
          "7d": share(
            add(todaySoFar, { checks: past?.checks7d ?? 0, failures: past?.failures7d ?? 0 }),
          ),
          "30d": share(
            add(todaySoFar, { checks: past?.checks30d ?? 0, failures: past?.failures30d ?? 0 }),
          ),
          "90d": share(
            add(todaySoFar, { checks: past?.checks90d ?? 0, failures: past?.failures90d ?? 0 }),
          ),
        },
        noOutageSince: answering ? (lastResolved.get(monitor.id) ?? monitor.createdAt) : null,
      };
      return [monitor.id, uptime];
    }),
  );
}
