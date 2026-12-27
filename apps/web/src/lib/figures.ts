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

export type Interval = { unit: "seconds" | "minutes" | "hours"; count: number };

/**
 * An interval in the unit it reads best in. One somebody typed is a whole
 * number of something and is shown exactly; a measured one is rounded to the
 * nearest minute or hour, since nobody needs "every 903 seconds".
 */
export function intervalUnit(seconds: number): Interval {
  if (seconds % 3600 === 0) return { unit: "hours", count: seconds / 3600 };
  if (seconds % 60 === 0) return { unit: "minutes", count: seconds / 60 };
  if (seconds < 120) return { unit: "seconds", count: seconds };
  if (seconds < 7200) return { unit: "minutes", count: Math.round(seconds / 60) };
  return { unit: "hours", count: Math.round(seconds / 3600) };
}
