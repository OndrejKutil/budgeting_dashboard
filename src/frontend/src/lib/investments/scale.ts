/** Chart top: the next round number that leaves five even gridlines. */
export function chartTop(max: number): number {
  if (!(max > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  return ([1, 1.2, 1.6, 2, 2.4, 2.8, 3.2, 4, 4.8, 6, 8, 10].find((factor) => factor * power >= max) ?? 10) * power;
}

/** Rounds an estimate so it doesn't look exact: 1 436 218 becomes 1 436 000, 4 312 becomes 4 310. */
export function roundEstimate(value: number): number {
  const size = Math.abs(value);
  const step = size >= 100_000 ? 1000 : size >= 10_000 ? 100 : size >= 1000 ? 10 : 1;
  return Math.round(value / step) * step;
}

/** Roughly how many units make one US dollar or euro, so sliders have useful steps in every currency. */
const UNITS: Record<string, number> = { CZK: 20, PLN: 4 };

/** An amount given in crowns, as a similarly round amount in the currency: 500 Kč is 100 zł or 25 €. */
export function roundAmount(crowns: number, currency: string): number {
  return (crowns / 20) * (UNITS[currency] ?? 1);
}

export function roundUpTo(value: number, step: number): number {
  return Math.ceil(value / step) * step;
}
