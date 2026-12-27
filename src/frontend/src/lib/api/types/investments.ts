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

/** One crash, per index. */
export interface IndexCrash {
  key: '2008' | '2020' | '2022';
  /** Currency the falls are in; 2008 is always USD. */
  currency: string;
  /** Fraction lost and months from the peak back to it (null = not there yet). Null = no prices from then. */
  falls: Record<IndexKey, { fall: number; months_to_recover: number | null } | null>;
}

/** GET /investments/index-history */
export interface IndexHistory {
  currency: string;
  /** YYYY-MM without gaps. The last month may still be running. */
  months: string[];
  /** Month-end level per index with dividends, in `currency`. */
  levels: Record<IndexKey, (number | null)[]>;
  crashes: IndexCrash[];
}

export type PurchasesKnown = 'none' | 'incomplete' | 'complete';

/** What is left of one purchase. */
export interface TaxLot {
  bought_on: string;
  /** First day it can be sold tax-free whatever the amount. */
  tax_free_from: string;
  tax_free: boolean;
  quantity: number;
  /** Price paid per piece, in CZK. */
  unit_cost: number;
}

export interface TaxHolding {
  key: string;
  ticker: string;
  name: string;
  /** Price of one piece now, in CZK. */
  price: number;
  value: number;
  /** "complete" when the purchases, minus sales, add up to what is owned. */
  purchases: PurchasesKnown;
  /** Oldest first. */
  lots: TaxLot[];
}

/** GET /investments/tax/overview. All money is in CZK, because the rules are Czech. */
export interface TaxOverview {
  /** Year a sale made today belongs to; in the last days of December it is the next one. */
  year: number;
  limit: number;
  tax_rate: number;
  /** Received for everything sold this year. */
  sold: number;
  /** Gain on this year's sales of pieces held up to three years; below zero for a loss. */
  gain: number;
  taxed_gain: number;
  purchases: PurchasesKnown;
  next_tax_free: { date: string; ticker: string; quantity: number; value: number }[];
  holdings: TaxHolding[];
  t212: {
    available: boolean;
    connected: boolean;
    orders_error: 'no_permission' | null;
    /** Part of the order history is still to be read by the next syncs. */
    reading: boolean;
  };
}

/** GET /investments/stock-search */
export interface StockMatch {
  symbol: string;
  name: string;
  exchange: string;
  type: 'stock' | 'etf';
}

/** POST /investments/model */
export interface ModelRequest {
  items: { symbol: string; amount: number }[];
  years: number;
  monthly: boolean;
  currency: string;
  /** Fraction; null takes the default of the currency. */
  savings_rate: number | null;
}

export interface ModelOutcome {
  values: number[];
  paid: number;
  yearly_return: number | null;
  worst_fall: number;
}

export interface ModelData {
  currency: string;
  /** YYYY-MM; the last one may still be running. */
  months: string[];
  monthly: boolean;
  limited_by: string | null;
  stocks: { symbol: string; name: string; currency: string }[];
  idea: ModelOutcome;
  portfolio: ModelOutcome | null;
  left_out: string[];
  all_world: ModelOutcome | null;
  savings: ModelOutcome;
  savings_rate: number;
}
