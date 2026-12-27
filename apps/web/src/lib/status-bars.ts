/** How a day went, for the colour of its bar. `none` is a day without checks: neither good nor bad. */
export type DayTone = "none" | "up" | "partial" | "down";

/** A day with at least this share of its checks passing had only a short outage. */
const SHORT_OUTAGE_SHARE = 0.95;

/** The colour a day's bar gets from what its checks added up to. */
export function dayTone(day: { checks: number; failures: number }): DayTone {
  if (day.checks === 0) return "none";
  if (day.failures === 0) return "up";
  return (day.checks - day.failures) / day.checks >= SHORT_OUTAGE_SHARE ? "partial" : "down";
}

/** The share of a day's checks that passed, or null for a day without checks. */
export function dayAvailability(day: { checks: number; failures: number }): number | null {
  return day.checks === 0 ? null : (day.checks - day.failures) / day.checks;
}

export type Overall = { tone: "up" | "degraded" | "down" | "noData"; count: number };

/**
 * The one line at the top of the page: the worst of what the services are
 * doing, and how many of them are doing it. Paused and not-yet-checked
 * services say nothing either way.
 */
export function overallOf(statuses: string[]): Overall {
  const count = (status: string) => statuses.filter((each) => each === status).length;
  if (count("down") > 0) return { tone: "down", count: count("down") };
  if (count("degraded") > 0) return { tone: "degraded", count: count("degraded") };
  if (count("up") > 0) return { tone: "up", count: count("up") };
  return { tone: "noData", count: 0 };
}
