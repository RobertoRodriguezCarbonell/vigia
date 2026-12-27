import { type Database, schema } from "@vigia/db";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";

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
