import type { IndexKey, InvestmentHolding, InvestmentSpan } from '@/lib/api/types';
import type { DashboardTranslationKey } from '@/lib/i18n';

export const TABS = ['overview', 'performance', 'holdings', 'forecast', 'whatif', 'tax'] as const;
export type Tab = (typeof TABS)[number];
export const isTab = (value: string | null): value is Tab => (TABS as readonly (string | null)[]).includes(value);

export const TAB_LABEL_KEY: Record<Tab, DashboardTranslationKey> = {
  overview: 'pages.investments.tabOverview',
  performance: 'pages.investments.tabPerformance',
  holdings: 'pages.investments.tabHoldings',
  forecast: 'pages.investments.tabForecast',
  whatif: 'pages.investments.tabWhatIf',
  tax: 'pages.investments.tabTax',
};

const SPAN_LABEL_KEY: Record<string, DashboardTranslationKey> = {
  '7d': 'pages.investments.span7d',
  '1m': 'pages.investments.span1m',
  '3m': 'pages.investments.span3m',
  ytd: 'pages.investments.spanYtd',
  '1y': 'pages.investments.span1y',
  all: 'pages.investments.spanAll',
};
export const SPANS = Object.keys(SPAN_LABEL_KEY) as InvestmentSpan[];
export const isYear = (span: string) => /^\d{4}$/.test(span);
/** A calendar year ("2025") is a period too; the backend checks it has data. */
export const isSpan = (value: string): value is InvestmentSpan => value in SPAN_LABEL_KEY || isYear(value);
export const spanLabel = (span: InvestmentSpan, t: (key: DashboardTranslationKey) => string) =>
  isYear(span) ? span : t(SPAN_LABEL_KEY[span]);

export const INDEX_LABEL_KEY: Record<IndexKey, DashboardTranslationKey> = {
  all_world: 'pages.investments.indexAllWorld',
  world: 'pages.investments.indexWorld',
  sp500: 'pages.investments.indexSp500',
  europe: 'pages.investments.indexEurope',
  emerging: 'pages.investments.indexEmerging',
  pacific: 'pages.investments.indexPacific',
};
export const INDEX_KEYS = Object.keys(INDEX_LABEL_KEY) as IndexKey[];
export const isIndexKey = (value: unknown): value is IndexKey => INDEX_KEYS.includes(value as IndexKey);

/** Which "...One / ...Few / ...Many" text fits this count in this language. */
export function pluralKey(locale: string, count: number, prefix: string): DashboardTranslationKey {
  const category = new Intl.PluralRules(locale).select(count);
  const suffix = category === 'one' ? 'One' : category === 'few' ? 'Few' : 'Many';
  return `pages.investments.${prefix}${suffix}` as DashboardTranslationKey;
}

/** Share of a holding in the portfolio, 0-100. */
export const shareOf = (holding: InvestmentHolding, total: number) => (total > 0 ? (holding.value / total) * 100 : 0);

/** The full name, unless it would only repeat the short code above it. */
export const secondLine = (holding: InvestmentHolding) => (holding.name === holding.ticker ? null : holding.name);

export const manualId = (holding: InvestmentHolding) => holding.key.slice('manual:'.length);

/** Text colour of a gain or a loss. */
export const toneOf = (value: number) =>
  value > 0 ? 'text-success' : value < 0 ? 'text-destructive' : 'text-muted-foreground';

const TICKER = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;

/**
 * Reads the one "Name or ticker" field: "Vanguard FTSE All-World, VWCE" is a name and a ticker,
 * a single word in capitals is both, anything else is only a name.
 */
export function splitName(text: string): { name: string; ticker: string | null } {
  const trimmed = text.trim();
  const comma = trimmed.lastIndexOf(',');
  const last = trimmed.slice(comma + 1).trim();
  if (comma > 0 && TICKER.test(last)) return { name: trimmed.slice(0, comma).trim(), ticker: last };
  return { name: trimmed, ticker: TICKER.test(trimmed) ? trimmed : null };
}

export const joinName = (name: string, ticker: string | null) =>
  ticker === null || ticker === name ? name : `${name}, ${ticker}`;
