import type { IndexHistory, IndexKey } from '@/lib/api/types';
import { INDEX_KEYS, type IndexWeights } from './indexes';

export interface Strategy {
  id: string;
  /** Equal amounts every month, or everything at the start. */
  schedule: 'monthly' | 'start';
  /** Percent per index, together 100. */
  mix: IndexWeights;
}

export interface BacktestResult {
  /** Value at the start and after each month. */
  values: number[];
  /** Money-weighted return a year; null when nothing was invested. */
  yearlyReturn: number | null;
  /** Largest fall of the mix itself between month ends, without deposits hiding it. */
  worstFall: number;
}

/** The latest unbroken stretch of months in which every given index has a level, or null. */
export function commonMonths(history: IndexHistory, keys: IndexKey[]): { first: number; last: number } | null {
  if (keys.length === 0) return null;
  const complete = (month: number) => keys.every((key) => (history.levels[key]?.[month] ?? null) !== null);
  let last = history.months.length - 1;
  while (last >= 0 && !complete(last)) last--;
  if (last < 0) return null;
  let first = last;
  while (first > 0 && complete(first - 1)) first--;
  return { first, last };
}

export const indexesWithPrices = (history: IndexHistory) =>
  INDEX_KEYS.filter((key) => history.levels[key]?.some((level) => level !== null));

/**
 * What `total` would have become between two month indexes. Monthly deposits go in at the start of
 * each month. The mix is put back to its shares every month. Null when an index lacks prices.
 */
export function backtest(
  history: IndexHistory,
  { schedule, mix }: Pick<Strategy, 'schedule' | 'mix'>,
  { from, to, total }: { from: number; to: number; total: number },
): BacktestResult | null {
  const parts = INDEX_KEYS.filter((key) => (mix[key] ?? 0) > 0);
  const months = to - from;
  const deposit = schedule === 'monthly' ? total / months : 0;
  let value = schedule === 'monthly' ? 0 : total;
  let level = 1;
  let peak = 1;
  let worstFall = 0;
  const values = [value];

  for (let month = from + 1; month <= to; month++) {
    let growth = 0;
    for (const key of parts) {
      const before = history.levels[key]?.[month - 1];
      const after = history.levels[key]?.[month];
      if (!before || !after) return null;
      growth += (mix[key]! / 100) * (after / before);
    }
    value = (value + deposit) * growth;
    values.push(value);
    level *= growth;
    peak = Math.max(peak, level);
    worstFall = Math.max(worstFall, 1 - level / peak);
  }
  return { values, yearlyReturn: yearlyReturn(value, schedule, total, months), worstFall };
}

/** The steady yearly return that turns the same deposits into the same final value. */
function yearlyReturn(final: number, schedule: Strategy['schedule'], total: number, months: number): number | null {
  if (total <= 0 || months <= 0) return null;
  if (schedule === 'start') return (final / total) ** (12 / months) - 1;
  const deposit = total / months;
  let low = -0.9;
  let high = 1;
  for (let i = 0; i < 100; i++) {
    const rate = (low + high) / 2;
    let value = 0;
    for (let month = 0; month < months; month++) value = (value + deposit) * (1 + rate);
    if (value < final) low = rate;
    else high = rate;
  }
  return (1 + low) ** 12 - 1;
}
