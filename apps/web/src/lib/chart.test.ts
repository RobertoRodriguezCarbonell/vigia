import { describe, expect, it } from "vitest";
import { axisFor, runsOf } from "./chart";

describe("the value axis of a chart", () => {
  it("ends on a round number at or above the largest value, in four steps", () => {
    expect(axisFor(42)).toEqual({ max: 60, ticks: [0, 20, 40, 60] });
    expect(axisFor(100)).toEqual({ max: 100, ticks: [0, 25, 50, 75, 100] });
    expect(axisFor(730)).toEqual({ max: 800, ticks: [0, 200, 400, 600, 800] });
    expect(axisFor(1200)).toEqual({ max: 1500, ticks: [0, 500, 1000, 1500] });
  });

  it("still has room when every value is zero or there is none", () => {
    expect(axisFor(0)).toEqual({ max: 4, ticks: [0, 1, 2, 3, 4] });
  });
});

describe("the runs of a line with gaps", () => {
  it("is one run when every point has a value", () => {
    expect(runsOf([5, 6, 7])).toEqual([[0, 1, 2]]);
  });

  it("breaks the line where there is no data, instead of joining across it", () => {
    expect(runsOf([5, null, null, 6, 7, null, 8])).toEqual([[0], [3, 4], [6]]);
  });

  it("has no runs without data", () => {
    expect(runsOf([null, null])).toEqual([]);
    expect(runsOf([])).toEqual([]);
  });
});
