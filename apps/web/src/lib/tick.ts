import { runTick, type TickSource, type TickSummary } from "@vigia/engine";
import { getDb } from "./db";

/**
 * How long the checks of one call may take. The routes that call this allow
 * themselves 300 seconds; the rest is left for sending notifications.
 */
const TICK_BUDGET_MS = 240_000;

/** Runs one tick for a serverless trigger, or returns null when there is no database to run it on. */
export async function runTickNow(source: TickSource): Promise<TickSummary | null> {
  const db = getDb();
  if (!db) return null;
  return runTick(db, { source, budgetMs: TICK_BUDGET_MS });
}
