import { type Database, schema } from "@vigia/db";
import { desc } from "drizzle-orm";

export type EngineStatus = {
  /** When the engine last ran, or null if it never has. */
  lastTickAt: Date | null;
  /**
   * How far apart the latest ticks really were, in seconds, whatever triggered
   * them. Null until there are two ticks to compare.
   */
  cadenceSeconds: number | null;
};

/** How many of the latest ticks the cadence is measured over: few enough to follow a change of trigger soon. */
const CADENCE_TICKS = 11;
/** How much slower than configured the engine may run before it counts: triggers are never exactly on time. */
const CADENCE_TOLERANCE = 1.1;

/**
 * When the engine last ran and how often it really runs. The cadence is the
 * typical gap between the latest ticks, so one late tick does not change it.
 */
export async function getEngineStatus(db: Database): Promise<EngineStatus> {
  const latest = await db
    .select({ ranAt: schema.ticks.ranAt })
    .from(schema.ticks)
    .orderBy(desc(schema.ticks.ranAt))
    .limit(CADENCE_TICKS);

  const gaps = latest
    .slice(1)
    .map((tick, index) => (latest[index] as typeof tick).ranAt.getTime() - tick.ranAt.getTime())
    .sort((a, b) => a - b);
  const typicalGapMs = gaps[Math.floor(gaps.length / 2)];

  return {
    lastTickAt: latest[0]?.ranAt ?? null,
    cadenceSeconds: typicalGapMs === undefined ? null : Math.round(typicalGapMs / 1000),
  };
}

export type EffectiveInterval = {
  /** How often the monitor is really checked. */
  seconds: number;
  /** True when that is worse than what the monitor asks for. */
  slower: boolean;
};

/**
 * How often a monitor is really checked: a monitor is only checked when the
 * engine runs, so never more often than the engine's cadence.
 */
export function effectiveInterval(
  intervalSeconds: number,
  cadenceSeconds: number | null,
): EffectiveInterval {
  if (cadenceSeconds === null || cadenceSeconds <= intervalSeconds * CADENCE_TOLERANCE) {
    return { seconds: intervalSeconds, slower: false };
  }
  return { seconds: cadenceSeconds, slower: true };
}
