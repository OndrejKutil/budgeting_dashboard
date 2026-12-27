import type { IndexCrash, IndexKey } from '@/lib/api/types';

export const INDEX_KEYS: IndexKey[] = ['all_world', 'world', 'sp500', 'europe', 'emerging', 'pacific'];

/** Part of a portfolio per index. Any scale: shares, percentages or money. */
export type IndexWeights = Partial<Record<IndexKey, number>>;

const used = (weights: IndexWeights) => INDEX_KEYS.filter((key) => (weights[key] ?? 0) > 0);
export const totalWeight = (weights: IndexWeights) => used(weights).reduce((sum, key) => sum + weights[key]!, 0);

/** Money per index, from holdings and the index each one moves like. */
export function weightsOf(holdings: { moves_like: IndexKey; value: number }[]): IndexWeights {
  const weights: IndexWeights = {};
  for (const holding of holdings) weights[holding.moves_like] = (weights[holding.moves_like] ?? 0) + holding.value;
  return weights;
}

/**
 * Fraction of the portfolio lost in a past crash. Each part falls like its index, so it is the
 * average by money. Null when an index has no prices from then.
 */
export function portfolioCrash(weights: IndexWeights, crash: IndexCrash): number | null {
  const total = totalWeight(weights);
  if (total <= 0) return null;
  let fall = 0;
  for (const key of used(weights)) {
    const index = crash.falls[key];
    if (!index) return null;
    fall += (weights[key]! / total) * index.fall;
  }
  return fall;
}
