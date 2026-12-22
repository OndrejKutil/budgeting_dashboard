import type { IndexCrash, IndexHistory, IndexKey } from '@/lib/api/types';

export const INDEX_KEYS: IndexKey[] = ['all_world', 'world', 'sp500', 'europe', 'emerging', 'pacific'];

/** Part of a portfolio per index. Any scale: shares, percentages or money. */
export type IndexWeights = Partial<Record<IndexKey, number>>;

export type Region = 'us' | 'europe' | 'pacific' | 'emerging' | 'other';
export const REGIONS: Region[] = ['us', 'europe', 'pacific', 'emerging', 'other'];

/**
 * Approximate region shares, autumn 2026.
 * all_world: Vanguard Total World Stock ETF fact sheet of 30 Sep 2026 (US, Japan, Korea, Canada),
 *   smaller countries from MSCI's breakdown of the ACWI IMI of 30 Jun 2026.
 * world: iShares MSCI World ETF, 18 Dec 2026.
 * FTSE counts Korea as developed, so it is in Asia-Pacific. "other" is Canada and Israel.
 */
const REGION_SHARES: Record<IndexKey, Record<Region, number>> = {
  all_world: { us: 0.624, europe: 0.137, pacific: 0.108, emerging: 0.097, other: 0.034 },
  world: { us: 0.73, europe: 0.154, pacific: 0.079, emerging: 0, other: 0.037 },
  sp500: { us: 1, europe: 0, pacific: 0, emerging: 0, other: 0 },
  europe: { us: 0, europe: 1, pacific: 0, emerging: 0, other: 0 },
  emerging: { us: 0, europe: 0, pacific: 0, emerging: 1, other: 0 },
  pacific: { us: 0, europe: 0, pacific: 1, emerging: 0, other: 0 },
};

const used = (weights: IndexWeights) => INDEX_KEYS.filter((key) => (weights[key] ?? 0) > 0);
export const totalWeight = (weights: IndexWeights) => used(weights).reduce((sum, key) => sum + weights[key]!, 0);

/** Money per index, from holdings and the index each one moves like. */
export function weightsOf(holdings: { moves_like: IndexKey; value: number }[]): IndexWeights {
  const weights: IndexWeights = {};
  for (const holding of holdings) weights[holding.moves_like] = (weights[holding.moves_like] ?? 0) + holding.value;
  return weights;
}

export function regionShares(weights: IndexWeights): Record<Region, number> {
  const total = totalWeight(weights);
  const shares: Record<Region, number> = { us: 0, europe: 0, pacific: 0, emerging: 0, other: 0 };
  for (const key of used(weights)) {
    for (const region of REGIONS) shares[region] += (REGION_SHARES[key][region] * weights[key]!) / total;
  }
  return shares;
}

export interface PortfolioCrash {
  /** Fraction lost. */
  fall: number;
  /** Null when one of the indexes isn't back yet. */
  monthsToRecover: number | null;
}

/**
 * Each part falls like its index, so the fall is the average by money. The way back is averaged
 * the same way, which is why it is only shown rounded. Null when an index has no prices from then.
 */
export function portfolioCrash(weights: IndexWeights, crash: IndexCrash): PortfolioCrash | null {
  const total = totalWeight(weights);
  if (total <= 0) return null;
  let fall = 0;
  let months: number | null = 0;
  for (const key of used(weights)) {
    const index = crash.falls[key];
    if (!index) return null;
    const share = weights[key]! / total;
    fall += share * index.fall;
    months = months === null || index.months_to_recover === null ? null : months + share * index.months_to_recover;
  }
  return { fall, monthsToRecover: months };
}

/** Monthly returns of the given indexes over the months all of them have. The running month is left out. */
function commonReturns(history: IndexHistory, keys: IndexKey[]): number[][] {
  const lastFull = history.months.length - 2;
  const returns: number[][] = keys.map(() => []);
  for (let month = 1; month <= lastFull; month++) {
    const pairs = keys.map((key) => [history.levels[key][month - 1], history.levels[key][month]]);
    if (pairs.some(([before, after]) => before === null || after === null)) continue;
    pairs.forEach(([before, after], i) => returns[i].push(after! / before! - 1));
  }
  return returns;
}

function covariance(a: number[], b: number[]): number {
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const meanA = mean(a);
  const meanB = mean(b);
  return a.reduce((sum, value, i) => sum + (value - meanA) * (b[i] - meanB), 0) / (a.length - 1);
}

/** Fewer months than this say little about ups and downs. */
const MIN_MONTHS = 24;

/**
 * Yearly volatility of a mix of indexes from past monthly prices. It uses how the indexes moved
 * together (their covariance), so a mix is calmer than the average of its parts. Every index with
 * prices takes part in choosing the months, so that two mixes are always compared on the same ones.
 */
export function mixVolatility(history: IndexHistory, weights: IndexWeights): number | null {
  const total = totalWeight(weights);
  const keys = INDEX_KEYS.filter((key) => history.levels[key]?.some((level) => level !== null));
  if (total <= 0 || used(weights).some((key) => !keys.includes(key))) return null;
  const returns = commonReturns(history, keys);
  if (returns[0].length < MIN_MONTHS) return null;
  let variance = 0;
  keys.forEach((a, i) => {
    keys.forEach((b, j) => {
      const product = (weights[a] ?? 0) * (weights[b] ?? 0);
      if (product > 0) variance += (product / (total * total)) * covariance(returns[i], returns[j]);
    });
  });
  return Math.sqrt(variance * 12);
}
