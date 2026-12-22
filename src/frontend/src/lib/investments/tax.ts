import type { TaxHolding, TaxOverview } from '@/lib/api/types';

export interface SaleEstimate {
  /** Sold this year including this sale. */
  sold: number;
  /** Part of this sale that comes from pieces held over three years. */
  olderThanThreeYears: number;
  /** Taxed gain of the whole year; 0 within the limit. */
  taxedGain: number;
  tax: number;
  overLimit: boolean;
}

/**
 * Tax for the year if `amount` CZK of a holding is sold today, oldest pieces first. The same rule
 * as match_orders + taxed_gain in the backend's helper/investment_tax.py.
 */
export function estimateSale(overview: TaxOverview, holding: TaxHolding, amount: number): SaleEstimate {
  let left = holding.price > 0 ? amount / holding.price : 0;
  let olderThanThreeYears = 0;
  let gain = overview.gain;
  for (const lot of holding.lots) {
    const pieces = Math.min(lot.quantity, left);
    left -= pieces;
    if (lot.tax_free) olderThanThreeYears += pieces * holding.price;
    else gain += pieces * (holding.price - lot.unit_cost);
  }
  const sold = overview.sold + amount;
  const overLimit = sold > overview.limit;
  const taxedGain = overLimit ? Math.max(0, gain) : 0;
  return { sold, olderThanThreeYears, taxedGain, tax: taxedGain * overview.tax_rate, overLimit };
}

/** Step of the amount slider: fine enough for a small holding, round for a large one. */
export function sliderStep(max: number): number {
  if (max >= 20_000) return 500;
  return max >= 2_000 ? 50 : 1;
}
