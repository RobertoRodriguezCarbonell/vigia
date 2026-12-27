export type Axis = { max: number; ticks: number[] };

/**
 * A value axis from zero to a round number at or above the largest value,
 * marked in about four round steps.
 */
export function axisFor(largest: number): Axis {
  const top = largest > 0 ? largest : 4;
  const rough = top / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((size) => size * magnitude).find((size) => size >= rough);
  if (step === undefined) throw new Error("No step fits the axis.");
  const count = Math.ceil(top / step);
  return {
    max: count * step,
    ticks: Array.from({ length: count + 1 }, (_, index) => index * step),
  };
}

/**
 * The stretches of a series that can be joined with a line: the positions of
 * consecutive points that have a value. A gap ends a run, so the line never
 * crosses time without data.
 */
export function runsOf(values: (number | null)[]): number[][] {
  const runs: number[][] = [];
  let current: number[] | null = null;
  values.forEach((value, index) => {
    if (value === null) {
      current = null;
    } else if (current) {
      current.push(index);
    } else {
      current = [index];
      runs.push(current);
    }
  });
  return runs;
}
