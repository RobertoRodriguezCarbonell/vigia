import { type Database, schema } from "@vigia/db";
import { desc } from "drizzle-orm";

/** What triggered a tick: the long-running worker, a platform schedule or an external caller. */
export type TickSource = "worker" | "schedule" | "external";

export type TickOptions = {
  source: TickSource;
  /** Injected so tests control time. */
  now?: Date;
};

export type EngineStatus = {
  /** When the engine last ran, or null if it never has. */
  lastTickAt: Date | null;
};

/**
 * Runs one pass of the engine. For now it only records that it ran; checks,
 * incidents and notifications hang off this same entry point as they arrive.
 */
export async function runTick(db: Database, options: TickOptions): Promise<void> {
  await db.insert(schema.ticks).values({
    source: options.source,
    ranAt: options.now ?? new Date(),
  });
}

export async function getEngineStatus(db: Database): Promise<EngineStatus> {
  const [last] = await db
    .select({ ranAt: schema.ticks.ranAt })
    .from(schema.ticks)
    .orderBy(desc(schema.ticks.ranAt))
    .limit(1);
  return { lastTickAt: last?.ranAt ?? null };
}
