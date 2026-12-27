import { describe, expect, it } from "vitest";
import { dayAvailability, dayTone, overallOf } from "./status-bars";

describe("the bar of a day on the status page", () => {
  it("is grey for a day without checks: neither good nor bad", () => {
    expect(dayTone({ checks: 0, failures: 0 })).toBe("none");
    expect(dayAvailability({ checks: 0, failures: 0 })).toBeNull();
  });

  it("is green for a day whose checks all passed", () => {
    expect(dayTone({ checks: 1440, failures: 0 })).toBe("up");
    expect(dayAvailability({ checks: 1440, failures: 0 })).toBe(1);
  });

  it("tells a short outage from a long one", () => {
    // 72 minutes of a day checked every minute is exactly 5%.
    expect(dayTone({ checks: 1440, failures: 1 })).toBe("partial");
    expect(dayTone({ checks: 1440, failures: 72 })).toBe("partial");
    expect(dayTone({ checks: 1440, failures: 73 })).toBe("down");
    expect(dayTone({ checks: 3, failures: 3 })).toBe("down");
    expect(dayAvailability({ checks: 4, failures: 1 })).toBe(0.75);
  });
});

describe("the line at the top of the status page", () => {
  it("says the worst of what the services are doing, and how many", () => {
    expect(overallOf(["up", "up", "up"])).toEqual({ tone: "up", count: 3 });
    expect(overallOf(["up", "degraded", "degraded"])).toEqual({ tone: "degraded", count: 2 });
    expect(overallOf(["up", "degraded", "down"])).toEqual({ tone: "down", count: 1 });
  });

  it("takes paused and not-yet-checked services as saying nothing", () => {
    expect(overallOf(["up", "paused", "pending"])).toEqual({ tone: "up", count: 1 });
    expect(overallOf(["paused", "pending"])).toEqual({ tone: "noData", count: 0 });
    expect(overallOf([])).toEqual({ tone: "noData", count: 0 });
  });
});
