import type { T212HistorySpan, T212Metrics, T212MetricsPoint } from './base';
import type { IndexKey, InvestmentsData } from './investments';

/** Periods the page offers; a past calendar year ("2025") works too. */
export type InvestmentSpan = T212HistorySpan;

export interface InvestmentPerformancePoint extends T212MetricsPoint {
  /** Paid in up to that day; null until Trading 212's deposits are fully read. */
  net_deposits: number | null;
  /** Part of the value that is uninvested cash at Trading 212. */
  cash: number | null;
}

/** GET /investments/performance: Trading 212 and typed-in holdings together. */
export interface InvestmentPerformance extends T212Metrics {
  series: InvestmentPerformancePoint[];
}

export interface HoldingPurchase {
  quantity: number;
  /** Paid for one piece, in the holding's currency. */
  price: number;
  /** YYYY-MM-DD */
  bought_on: string;
}

/** GET /investments/holdings/{id} */
export interface HoldingDetail {
  id: string;
  name: string;
  ticker: string | null;
  currency: string;
  current_price: number;
  moves_like: IndexKey;
  purchases: HoldingPurchase[];
}

/** PUT /investments/holdings/{id}: the whole holding, purchases left out are removed. */
export interface HoldingUpdateRequest {
  name: string;
  ticker: string | null;
  current_price: number;
  /** Null = the backend guesses it from the name. */
  moves_like: IndexKey | null;
  purchases: HoldingPurchase[];
}

/** POST /investments/holdings */
export interface HoldingCreateRequest extends HoldingUpdateRequest {
  currency: string;
}

/** Only the fields that are sent change; null clears one. */
export interface HoldingSetting {
  key: string;
  target_pct?: number | null;
  moves_like?: IndexKey | null;
}

interface Envelope<T> {
  data: T;
  success: boolean;
  message: string;
}
export type InvestmentsResponse = Envelope<InvestmentsData>;
export type InvestmentPerformanceResponse = Envelope<InvestmentPerformance>;
export type HoldingDetailResponse = Envelope<HoldingDetail>;
export type MovesLikeResponse = Envelope<{ moves_like: IndexKey }>;
