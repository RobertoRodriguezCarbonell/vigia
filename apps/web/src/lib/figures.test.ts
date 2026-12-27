import { describe, expect, it } from "vitest";
import { largestUnit, roundDownAvailability } from "./figures";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("showing availability", () => {
  it("keeps two decimals of the percentage", () => {
    expect(roundDownAvailability(0.75)).toBe(0.75);
    expect(roundDownAvailability(0.9995)).toBe(0.9995);
    expect(roundDownAvailability(19 / 21)).toBe(0.9047);
  });

  it("never rounds up to 100% while there was a failure", () => {
    expect(roundDownAvailability(0.99999)).toBe(0.9999);
    expect(roundDownAvailability(1)).toBe(1);
  });
});

describe("showing how long something has lasted", () => {
  it("uses the largest unit that fits, rounding down", () => {
    expect(largestUnit(59 * MINUTE)).toEqual({ unit: "minutes", count: 59 });
    expect(largestUnit(HOUR)).toEqual({ unit: "hours", count: 1 });
    expect(largestUnit(47 * HOUR + 59 * MINUTE)).toEqual({ unit: "hours", count: 47 });
    expect(largestUnit(2 * DAY)).toEqual({ unit: "days", count: 2 });
    expect(largestUnit(400 * DAY)).toEqual({ unit: "days", count: 400 });
  });

  it("is zero minutes for less than a minute, and for a clock that is behind", () => {
    expect(largestUnit(59_000)).toEqual({ unit: "minutes", count: 0 });
    expect(largestUnit(-5 * MINUTE)).toEqual({ unit: "minutes", count: 0 });
  });
});
