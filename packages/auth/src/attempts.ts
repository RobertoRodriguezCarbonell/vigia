import { type Database, schema } from "@vigia/db";
import { and, count, eq, gt, lte, sql } from "drizzle-orm";

export type AttemptKind = schema.AuthAttemptKind;

/** How far back failures count. */
export const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
/** Failures one address may make in the window before it has to wait. */
export const MAX_ATTEMPTS_PER_CLIENT = 10;
/**
 * Failures from all addresses together before everyone has to wait. An address
 * can be faked behind some proxies, so this is what bounds guessing for real.
 */
export const MAX_ATTEMPTS_TOTAL = 100;

/** Whether this client, or everyone together, has failed too often lately to be allowed another try. */
export async function tooManyAttempts(
  db: Database,
  kind: AttemptKind,
  client: string,
  now: Date = new Date(),
): Promise<boolean> {
  const since = new Date(now.getTime() - ATTEMPT_WINDOW_MS);
  const [row] = await db
    .select({
      total: count(),
      fromClient:
        sql<number>`count(*) filter (where ${schema.authAttempts.client} = ${client})`.mapWith(
          Number,
        ),
    })
    .from(schema.authAttempts)
    .where(and(eq(schema.authAttempts.kind, kind), gt(schema.authAttempts.attemptedAt, since)));
  if (!row) return false;
  return row.fromClient >= MAX_ATTEMPTS_PER_CLIENT || row.total >= MAX_ATTEMPTS_TOTAL;
}

/** Remembers a wrong password or code, and forgets the ones too old to count. */
export async function recordFailedAttempt(
  db: Database,
  kind: AttemptKind,
  client: string,
  now: Date = new Date(),
): Promise<void> {
  const since = new Date(now.getTime() - ATTEMPT_WINDOW_MS);
  await db.delete(schema.authAttempts).where(lte(schema.authAttempts.attemptedAt, since));
  await db.insert(schema.authAttempts).values({ kind, client, attemptedAt: now });
}
