import { type Database, schema } from "@vigia/db";
import { seal } from "@vigia/notify";
import { eq, lt, sql } from "drizzle-orm";
import { withoutLogin } from "./check";
import { DEFAULT_RETENTION_DAYS } from "./settings";

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * How long the record of ticks is kept. They only serve to tell how often the
 * engine really runs, and a worker writes one every few seconds.
 */
const TICK_RETENTION_DAYS = 7;

/** The first moment of the UTC day `date` falls on. */
export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * Once an hour, and on the first tick of each UTC day, adds up the finished
 * days into daily aggregates and deletes what is past its retention. The rest
 * of the ticks do nothing here. One transaction: a pass that fails is not
 * counted as done, and the next tick tries again.
 */
export async function runDueMaintenance(db: Database, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const claim = await claimPass(tx, now);
    if (!claim) return;

    await aggregateFinishedDays(tx, claim.since, startOfUtcDay(now));
    await sealLoginsInAddresses(tx);

    const [settings] = await tx
      .select({ retentionDays: schema.settings.retentionDays })
      .from(schema.settings)
      .where(eq(schema.settings.id, 1));
    const retentionDays = settings?.retentionDays ?? DEFAULT_RETENTION_DAYS;
    await tx
      .delete(schema.checkResults)
      .where(lt(schema.checkResults.checkedAt, new Date(now.getTime() - retentionDays * DAY_MS)));
    await tx
      .delete(schema.ticks)
      .where(lt(schema.ticks.ranAt, new Date(now.getTime() - TICK_RETENTION_DAYS * DAY_MS)));
  });
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Moves the login out of the address of every HTTP monitor that still has one
 * there, from before logins had a place of their own, and seals its password.
 * A monitor that cannot be done now (no VIGIA_SECRET to seal with) is left
 * for the next pass: its address is never shown with the login in any case.
 */
async function sealLoginsInAddresses(tx: Transaction): Promise<void> {
  const withLogin = await tx
    .select({ id: schema.monitors.id, config: schema.monitors.config })
    .from(schema.monitors)
    // "://", then something with no slash in it, then "@": a login before the host.
    .where(
      sql`${schema.monitors.type} = 'http' and ${schema.monitors.config}->>'url' ~ '^[a-z]+://[^/?#]*@'`,
    )
    .for("update");
  for (const monitor of withLogin) {
    const config = monitor.config as schema.HttpMonitorConfig;
    const { url, login } = withoutLogin(config.url);
    if (!login) continue;
    try {
      // A login the monitor was given since wins; the one in the address is only dropped.
      const basicAuth = config.basicAuth ?? {
        username: login.username,
        password: seal(login.password),
      };
      await tx
        .update(schema.monitors)
        .set({ config: { ...config, url, basicAuth } })
        .where(eq(schema.monitors.id, monitor.id));
    } catch (error) {
      console.error(`Could not seal the login of monitor ${monitor.id}:`, error);
    }
  }
}

/**
 * Takes the pass if one is due, in a single statement, so overlapping ticks
 * never both run it. Returns the day to aggregate from: the day before the
 * previous pass, so a check that was still running when its day ended is
 * counted too. Null the first time, when every day there is must be added up.
 */
async function claimPass(tx: Transaction, now: Date): Promise<{ since: string | null } | null> {
  const moment = sql`${now.toISOString()}::timestamptz`;
  const result = await tx.execute<{ since: string | null }>(sql`
    with previous as (select maintenance_ran_at from settings where id = 1)
    insert into settings (id, maintenance_ran_at) values (1, ${moment})
    on conflict (id) do update set maintenance_ran_at = excluded.maintenance_ran_at
    where settings.maintenance_ran_at is null
      or settings.maintenance_ran_at <= ${moment} - interval '1 hour'
      or (settings.maintenance_ran_at at time zone 'UTC')::date < (${moment} at time zone 'UTC')::date
    returning (
      select to_char((maintenance_ran_at at time zone 'UTC') - interval '1 day', 'YYYY-MM-DD')
      from previous
    ) as since
  `);
  const [claimed] = result.rows;
  return claimed ? { since: claimed.since } : null;
}

/**
 * Writes one row per monitor and UTC day, for the days that have ended.
 * Latency is that of the checks that got an answer: a timeout says nothing
 * about how fast the service is. A day already added up is only replaced by a
 * count at least as high, so results deleted since then cannot shrink it.
 */
async function aggregateFinishedDays(
  tx: Transaction,
  since: string | null,
  today: Date,
): Promise<void> {
  const from = since === null ? sql`true` : sql`checked_at >= ${`${since}T00:00:00Z`}::timestamptz`;
  await tx.execute(sql`
    insert into daily_aggregates (monitor_id, day, checks, failures, latency_avg_ms, latency_p95_ms)
    select
      monitor_id,
      (checked_at at time zone 'UTC')::date,
      count(*)::integer,
      (count(*) filter (where status = 'down'))::integer,
      round(avg(latency_ms) filter (where status <> 'down'))::integer,
      round(
        percentile_cont(0.95) within group (order by latency_ms) filter (where status <> 'down')
      )::integer
    from check_results
    where checked_at < ${today.toISOString()}::timestamptz and ${from}
    group by 1, 2
    on conflict (monitor_id, day) do update set
      checks = excluded.checks,
      failures = excluded.failures,
      latency_avg_ms = excluded.latency_avg_ms,
      latency_p95_ms = excluded.latency_p95_ms
    where excluded.checks >= daily_aggregates.checks
  `);
}
