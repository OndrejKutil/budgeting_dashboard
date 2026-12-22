/** Expected growth of the average outcome per year. */
export const EXPECTED_RETURN = 0.07;
/** Standard deviation of yearly (log) returns. */
export const VOLATILITY = 0.15;
export const MAX_YEARS = 40;
export const RUNS = 4000;

export const PERCENTILES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9] as const;

export interface Forecast {
  /** Months from now of each point; starts with 0 and ends with years * 12. */
  months: number[];
  /** One row per point, in the order of PERCENTILES. */
  percentiles: number[][];
  /** Today's value plus the deposits so far. */
  paid: number[];
  /** Share of runs that end at or above the target, 0..1. */
  chance: number;
}

const CHART_POINTS = 40;

/** Small seeded generator (mulberry32), so every visit and every drag uses the same random runs. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Monthly growth factors, month by month (RUNS values for each). Every draw is used twice, as z
 * and -z, which keeps the middle and the average close to their exact values with fewer runs.
 * With the log drift ln(1 + r) - s²/2 a year, the average outcome grows by exactly r a year.
 */
export function growthFactors(expected: number, volatility: number, months: number, runs = RUNS): Float32Array {
  const next = random(20260101);
  const drift = Math.log(1 + expected) / 12 - (volatility * volatility) / 24;
  const spread = volatility / Math.sqrt(12);
  const factors = new Float32Array(months * runs);
  for (let month = 0; month < months; month++) {
    for (let run = 0; run < runs; run += 2) {
      const z = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
      factors[month * runs + run] = Math.exp(drift + spread * z);
      factors[month * runs + run + 1] = Math.exp(drift - spread * z);
    }
  }
  return factors;
}

/** Value at a share of sorted results, between two of them when it falls there. */
function quantile(sorted: Float64Array, share: number): number {
  const position = (sorted.length - 1) * share;
  const low = Math.floor(position);
  const high = Math.min(low + 1, sorted.length - 1);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

/** Runs every path to the end: grow for a month, then add the deposit. */
export function simulate(
  factors: Float32Array,
  { value, deposit, years, target }: { value: number; deposit: number; years: number; target: number },
  runs = RUNS,
): Forecast {
  const totalMonths = years * 12;
  const step = Math.max(1, Math.round(totalMonths / CHART_POINTS));
  const paths = new Float64Array(runs).fill(value);
  const sorted = new Float64Array(runs);
  const forecast: Forecast = { months: [0], percentiles: [PERCENTILES.map(() => value)], paid: [value], chance: 0 };

  for (let month = 1; month <= totalMonths; month++) {
    const offset = (month - 1) * runs;
    for (let run = 0; run < runs; run++) paths[run] = paths[run] * factors[offset + run] + deposit;
    if (month % step === 0 || month === totalMonths) {
      sorted.set(paths);
      sorted.sort();
      forecast.months.push(month);
      forecast.percentiles.push(PERCENTILES.map((share) => quantile(sorted, share)));
      forecast.paid.push(value + deposit * month);
    }
  }
  let reached = 0;
  for (let run = 0; run < runs; run++) if (paths[run] >= target) reached++;
  forecast.chance = reached / runs;
  return forecast;
}

let assumedFactors: Float32Array | null = null;

/** The page's forecast: 7 % a year with 15 % ups and downs. */
export function forecast(input: { value: number; deposit: number; years: number; target: number }): Forecast {
  assumedFactors ??= growthFactors(EXPECTED_RETURN, VOLATILITY, MAX_YEARS * 12);
  return simulate(assumedFactors, input);
}

/** Exact middle result of a lump sum without deposits. */
export function medianLumpSum(value: number, years: number, volatility: number, expected = EXPECTED_RETURN): number {
  return value * Math.exp(years * (Math.log(1 + expected) - (volatility * volatility) / 2));
}
