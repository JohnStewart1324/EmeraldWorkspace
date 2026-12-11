/** How far an up/down arrow moves a number box. */
export type Stepper = (value: number, direction: 1 | -1) => number;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Dollar amounts: by $1,000 from $1,000 up, by $100 from $100 to $999, by $10 below that,
 * then by $1. Steps land on round numbers (1,100 down goes to 1,000, then 900).
 */
export const dollarStepper: Stepper = (value, direction) => {
  const v = Number.isFinite(value) ? value : 0;
  if (direction > 0) {
    const size = v >= 1000 ? 1000 : v >= 100 ? 100 : v >= 10 ? 10 : 1;
    return Math.floor(v / size) * size + size;
  }
  if (v <= 0) return v;
  // Going down from exactly 1,000 (or 100, 10) uses the smaller step: 1,000 → 900.
  const size = v > 1000 ? 1000 : v > 100 ? 100 : v > 10 ? 10 : 1;
  return Math.ceil(v / size) * size - size;
};

/** Percentages, years and other small counts: one whole unit per click. */
export const unitStepper: Stepper = (value, direction) => round2((Number.isFinite(value) ? value : 0) + direction);

/** Keep a stepped value within the box's min and max. */
export function clampStep(value: number, min?: number, max?: number) {
  let next = value;
  if (typeof min === "number" && next < min) next = min;
  if (typeof max === "number" && next > max) next = max;
  return round2(next);
}
