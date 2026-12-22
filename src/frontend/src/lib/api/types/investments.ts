/** Benchmark keys the backend has prices for (helper/market_data.BENCHMARKS). */
export type IndexKey = 'all_world' | 'world' | 'sp500' | 'europe' | 'emerging' | 'pacific';

/** One holding, from Trading 212 or typed in by hand. Money is in InvestmentsData.currency. */
export interface InvestmentHolding {
  /** "t212:<ticker>" or "manual:<holding id>" */
  key: string;
  source: 't212' | 'manual';
  name: string;
  /** Short code to show, e.g. "VWCE". Falls back to the name. */
  ticker: string;
  isin: string | null;
  quantity: number;
  /** Price of one piece now, in the display currency. */
  price: number;
  value: number;
  cost: number;
  gain: number;
  gain_pct: number | null;
  /** The index it is modelled on in forecasts and crash tests. */
  moves_like: IndexKey;
  /** Percent of the portfolio, 0-100. Null while no target is set. */
  target_pct: number | null;
}

/** GET /investments/ */
export interface InvestmentsData {
  currency: string;
  total_value: number;
  /** Uninvested cash at Trading 212; not in total_value. */
  cash: number;
  total_cost: number;
  holdings: InvestmentHolding[];
  t212: {
    /** The feature is switched on for this user; without it only typed-in holdings are offered. */
    available: boolean;
    connected: boolean;
    last_synced_at: string | null;
    status: string | null;
  };
}
