import { isIP } from "node:net";
import { type Database, schema } from "@vigia/db";
import { and, count, eq, gt, lte, sql } from "drizzle-orm";

export type AttemptKind = schema.AuthAttemptKind;

/** How far back attempts count. */
export const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
/** Wrong attempts one address may make in the window before it has to wait. */
export const MAX_ATTEMPTS_PER_CLIENT = 10;
/**
 * Wrong attempts from all addresses together before everyone has to wait. It is
 * what bounds guessing when addresses are unknown or keep changing. The price:
 * someone hammering the form can keep the admin out while they keep at it.
 */
export const MAX_ATTEMPTS_TOTAL = 100;
/** Stands for every visitor whose address cannot be trusted. */
export const UNKNOWN_CLIENT = "unknown";

// Arbitrary constant: everyone reserving an attempt of the same kind takes this lock.
const ATTEMPTS_LOCK_ID = 847_201_135;
const KIND_LOCK: Record<AttemptKind, number> = { signIn: 1, setup: 2, reset: 3 };

/**
 * The visitor's address according to `X-Forwarded-For`, counting back past the
 * proxies that are trusted to have added to it. Anything to the left of that
 * was written by the visitor and proves nothing.
 */
export function clientFromForwardedFor(
  forwardedFor: string | null,
  trustedProxies: number,
): string {
  if (!forwardedFor || !Number.isInteger(trustedProxies) || trustedProxies < 1) {
    return UNKNOWN_CLIENT;
  }
  const hops = forwardedFor.split(",").map((hop) => hop.trim());
  const address = hops[hops.length - trustedProxies];
  return address && isIP(address) !== 0 ? address : UNKNOWN_CLIENT;
}

/**
 * Takes one of the tries this client has left, before the password or code is
 * even looked at, so many requests at once cannot all slip under the limit.
 * Returns null when there are none left; otherwise a reservation to hand to
 * `releaseAttempt` if the attempt turns out right.
 */
export async function reserveAttempt(
  db: Database,
  kind: AttemptKind,
  client: string,
  now: Date = new Date(),
): Promise<number | null> {
  const since = new Date(now.getTime() - ATTEMPT_WINDOW_MS);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${ATTEMPTS_LOCK_ID}, ${KIND_LOCK[kind]})`);
    await tx.delete(schema.authAttempts).where(lte(schema.authAttempts.attemptedAt, since));

    const [recent] = await tx
      .select({
        total: count(),
        fromClient:
          sql<number>`count(*) filter (where ${schema.authAttempts.client} = ${client})`.mapWith(
            Number,
          ),
      })
      .from(schema.authAttempts)
      .where(and(eq(schema.authAttempts.kind, kind), gt(schema.authAttempts.attemptedAt, since)));
    const total = recent?.total ?? 0;
    const fromClient = recent?.fromClient ?? 0;
    // Unknown visitors share one name, so a limit per name would be a limit for everyone.
    const clientIsOut = client !== UNKNOWN_CLIENT && fromClient >= MAX_ATTEMPTS_PER_CLIENT;
    if (clientIsOut || total >= MAX_ATTEMPTS_TOTAL) return null;

    const [reserved] = await tx
      .insert(schema.authAttempts)
      .values({ kind, client, attemptedAt: now })
      .returning({ id: schema.authAttempts.id });
    return reserved?.id ?? null;
  });
}

/** Gives the try back: the password or code was right, so it does not count. */
export async function releaseAttempt(db: Database, reservation: number): Promise<void> {
  await db.delete(schema.authAttempts).where(eq(schema.authAttempts.id, reservation));
}
