/**
 * An availability share cut to two decimals of its percentage, always
 * downwards: 99.999% shows as 99.99%, never as a 100% that hides a failure.
 */
export function roundDownAvailability(share: number): number {
  // The tiny nudge undoes binary rounding: 0.9995 * 10000 is 9994.999…
  return Math.floor(share * 10_000 + 1e-6) / 10_000;
}

export type Duration = { unit: "minutes" | "hours" | "days"; count: number };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** A length of time in the largest unit that fits at least twice, rounded down. */
export function largestUnit(ms: number): Duration {
  if (ms >= 2 * DAY_MS) return { unit: "days", count: Math.floor(ms / DAY_MS) };
  if (ms >= HOUR_MS) return { unit: "hours", count: Math.floor(ms / HOUR_MS) };
  return { unit: "minutes", count: Math.max(0, Math.floor(ms / MINUTE_MS)) };
}
