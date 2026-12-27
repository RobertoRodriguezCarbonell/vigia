import { type Database, schema } from "@vigia/db";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";

/** The database, or a transaction on it. */
export type Executor = Pick<Database, "insert" | "update" | "select">;

export type Incident = {
  startedAt: Date;
  /** Null while the monitor is still down. */
  resolvedAt: Date | null;
  durationSeconds: number | null;
  /** What the failing check said when the incident opened. */
  reason: string;
};

/** Opens an incident for a monitor that is down, unless it already has one open. */
export async function openIncident(
  db: Executor,
  monitorId: string,
  reason: string,
  now: Date,
): Promise<void> {
  await db
    .insert(schema.incidents)
    .values({ monitorId, reason, startedAt: now })
    .onConflictDoNothing();
}

/** Closes the monitor's open incident, if it has one, and records how long it lasted. */
export async function closeOpenIncident(db: Executor, monitorId: string, now: Date): Promise<void> {
  const resolvedAt = sql`${now.toISOString()}::timestamptz`;
  await db
    .update(schema.incidents)
    .set({
      resolvedAt: now,
      durationSeconds: sql`greatest(0, round(extract(epoch from ${resolvedAt} - ${schema.incidents.startedAt})))::integer`,
    })
    .where(and(eq(schema.incidents.monitorId, monitorId), isNull(schema.incidents.resolvedAt)));
}

/** A monitor's incidents, oldest first. */
export async function listIncidents(db: Database, monitorId: string): Promise<Incident[]> {
  return db
    .select({
      startedAt: schema.incidents.startedAt,
      resolvedAt: schema.incidents.resolvedAt,
      durationSeconds: schema.incidents.durationSeconds,
      reason: schema.incidents.reason,
    })
    .from(schema.incidents)
    .where(eq(schema.incidents.monitorId, monitorId))
    .orderBy(asc(schema.incidents.startedAt), asc(schema.incidents.id));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A monitor's latest incidents, newest first. */
export async function listLatestIncidents(
  db: Database,
  monitorId: string,
  limit: number,
): Promise<Incident[]> {
  // An id that is not one matches nothing; asking the database would be an error.
  if (!UUID.test(monitorId)) return [];
  return db
    .select({
      startedAt: schema.incidents.startedAt,
      resolvedAt: schema.incidents.resolvedAt,
      durationSeconds: schema.incidents.durationSeconds,
      reason: schema.incidents.reason,
    })
    .from(schema.incidents)
    .where(eq(schema.incidents.monitorId, monitorId))
    .orderBy(desc(schema.incidents.startedAt), desc(schema.incidents.id))
    .limit(limit);
}

/** An incident together with the monitor it happened to. */
export type MonitorIncident = Incident & {
  id: number;
  monitorId: string;
  monitorName: string;
};

export type IncidentHistory = {
  /** Every incident still open, newest first. There is at most one per monitor. */
  open: MonitorIncident[];
  /** One page of the resolved incidents, newest first. */
  resolved: MonitorIncident[];
  /** Whether there are older resolved incidents after this page. */
  more: boolean;
};

/**
 * The incidents of every monitor. The open ones come whole, whatever the page:
 * they are few and they are what matters now. The resolved ones come a page at
 * a time. A deleted monitor takes its incidents with it.
 */
export async function listIncidentHistory(
  db: Database,
  options: { limit: number; offset?: number },
): Promise<IncidentHistory> {
  const { incidents, monitors } = schema;
  const everyIncident = () =>
    db
      .select({
        id: incidents.id,
        monitorId: incidents.monitorId,
        monitorName: monitors.name,
        startedAt: incidents.startedAt,
        resolvedAt: incidents.resolvedAt,
        durationSeconds: incidents.durationSeconds,
        reason: incidents.reason,
      })
      .from(incidents)
      .innerJoin(monitors, eq(monitors.id, incidents.monitorId));
  const newestFirst = [desc(incidents.startedAt), desc(incidents.id)];

  const [open, resolved] = await Promise.all([
    everyIncident()
      .where(isNull(incidents.resolvedAt))
      .orderBy(...newestFirst),
    // One more than asked for, to know whether another page follows.
    everyIncident()
      .where(isNotNull(incidents.resolvedAt))
      .orderBy(...newestFirst)
      .limit(options.limit + 1)
      .offset(options.offset ?? 0),
  ]);
  return {
    open,
    resolved: resolved.slice(0, options.limit),
    more: resolved.length > options.limit,
  };
}
