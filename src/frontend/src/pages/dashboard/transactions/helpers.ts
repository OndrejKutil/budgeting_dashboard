import type { DashboardTranslationKey } from '@/lib/i18n';
import { MERCHANTS_PATH } from '@/components/layout/nav-config';

export const PAGE_SIZES = [20, 50, 100] as const;
const PAGE_SIZE_KEY = 'budget-dashboard:transactions-per-page';

/** How many transactions a page shows, as last picked on this device. */
export function storedPageSize(): number {
  const stored = Number(localStorage.getItem(PAGE_SIZE_KEY));
  return (PAGE_SIZES as readonly number[]).includes(stored) ? stored : PAGE_SIZES[0];
}

export function storePageSize(size: number): void {
  localStorage.setItem(PAGE_SIZE_KEY, String(size));
}
export const DECIMAL_INPUT_PATTERN = "-?[0-9]*([.,][0-9]*)?";

// Categories are grouped by type in both the form picker and the filter, so the ordering
// lives here rather than inside either one's JSX.
export const CATEGORY_TYPE_ORDER = ['expense', 'income', 'saving', 'investment', 'exclude', 'transfer'] as const;
export const CATEGORY_TYPE_LABEL_KEY: Record<string, DashboardTranslationKey> = {
  expense: 'metrics.expenses', income: 'metrics.income', saving: 'types.saving',
  investment: 'metrics.investments', exclude: 'types.exclude', transfer: 'types.transfer',
};

/** Colour per category type: the row's side line and the category dot. */
export function typeColor(type: string): string {
  switch (type) {
    case 'income': return 'hsl(var(--success))';
    case 'saving': return 'hsl(var(--chart-savings))';
    case 'investment': return 'hsl(var(--chart-investment))';
    default: return 'hsl(var(--destructive))';
  }
}

/**
 * Filters persist to the URL and session storage as a single string, so a multi-select
 * stores its picks comma-joined. 'all' is the legacy sentinel for "no filter" and stays —
 * it keeps old bookmarked URLs working and reads better in the bar than an empty param.
 */
export function parseFilter(value: string): string[] {
  return !value || value === 'all' ? [] : value.split(',');
}

export function serializeFilter(values: string[]): string {
  return values.length ? values.join(',') : 'all';
}

/** The merchant filter holds names instead of ids; each is encoded, because a name may contain a comma. */
export function parseMerchantFilter(value: string): string[] {
  return parseFilter(value).map((name) => {
    try {
      return decodeURIComponent(name);
    } catch {
      return name; // typed into the URL by hand
    }
  });
}

export function serializeMerchantFilter(names: string[]): string {
  return serializeFilter(names.map(encodeURIComponent));
}

export function merchantUrl(name: string): string {
  return `${MERCHANTS_PATH}/${encodeURIComponent(name)}`;
}

/** What a transaction is called in lists: who was paid, or the note when there is no merchant. */
export function transactionTitle(transaction: { merchant?: string | null; notes?: string | null }): string | null {
  return transaction.merchant || transaction.notes || null;
}

/** `YYYY-MM` — how a picked month is stored, sent, and compared. */
function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** `monthsAgo(0)` is this month; the Date constructor rolls negative months into last year. */
export function monthsAgo(count: number): string {
  const now = new Date();
  return monthKey(new Date(now.getFullYear(), now.getMonth() - count, 1));
}

/**
 * Read the month filter, upgrading the format it used to have.
 *
 * Months were once bare numbers scoped to the Year select; they now carry their year so a
 * selection can span one (Nov + Dec + Jan). Saved sessions and shared links still hold the
 * old shape, and an unqualified "3" would reach the backend as a malformed month — so
 * anything without a year gets the selected one.
 */
export function parseMonths(value: string, fallbackYear: string): string[] {
  return parseFilter(value).map(month =>
    month.includes('-') ? month : `${fallbackYear}-${month.padStart(2, '0')}`,
  );
}

/**
 * A transfer writes two ledger rows. When the second create fails the first is already posted,
 * so the error message has to say that rather than implying nothing happened. Declared at module
 * scope so `instanceof` stays valid across re-renders.
 */
export class PartialTransferError extends Error {}

export function isNegativeAmountInput(value: string): boolean {
  return value.trim().startsWith('-');
}

export function toggleAmountSign(value: string): string {
  const trimmedValue = value.trim();

  if (!trimmedValue) return '-';
  if (trimmedValue.startsWith('-')) return trimmedValue.slice(1);

  return `-${trimmedValue}`;
}

/**
 * An FX rate and its reciprocal live on wildly different scales — 25.1234 CZK/EUR against
 * 0.0398 EUR/CZK — so a fixed decimal count either wastes digits on one side or throws
 * away precision on the other. Anchor on significant digits below 1 instead.
 */
export function formatRate(rate: number): string {
  return rate >= 1 ? rate.toFixed(4) : rate.toPrecision(4);
}

export function parseDecimalInput(value: string): number | null {
  const compactValue = value.trim().replace(/\s/g, '');
  if (!compactValue) return null;

  const lastComma = compactValue.lastIndexOf(',');
  const lastDot = compactValue.lastIndexOf('.');
  const decimalSeparator = lastComma > lastDot ? ',' : lastDot >= 0 ? '.' : '';

  let normalizedValue = compactValue;
  if (decimalSeparator) {
    const decimalIndex = decimalSeparator === ',' ? lastComma : lastDot;
    const integerPart = compactValue.slice(0, decimalIndex).replace(/[.,]/g, '');
    const decimalPart = compactValue.slice(decimalIndex + 1).replace(/[.,]/g, '');
    normalizedValue = `${integerPart}.${decimalPart}`;
  }

  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(normalizedValue)) return null;

  const parsedValue = Number(normalizedValue);
  return Number.isFinite(parsedValue) ? parsedValue : null;
}

/** Narrow symbol of a currency code ("Kč", "€"), falling back to the code itself. */
export function currencySymbol(currency: string): string {
  try {
    const part = new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
      .formatToParts(0)
      .find(p => p.type === 'currency');
    return part?.value ?? currency;
  } catch {
    return currency;
  }
}

export type TransactionField = 'amount' | 'category' | 'account' | 'toAccount' | 'destAmount' | 'fund'
  | 'payFund' | 'payAmount' | 'sharedParts';
export type TransactionMode = 'standard' | 'transfer' | 'withdrawal';

export interface TransactionFormData {
  amount: string;
  date: string;
  merchant: string;
  notes: string;
  category_id_fk: string;
  account_id_fk: string;
  savings_fund_id_fk: string;
  tags: number[];
  is_one_off: boolean;
}

/** "2 500": grouped for reading, and still what parseDecimalInput reads back in any language. */
export function groupThousands(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** "Pay from a fund" in the add form. */
export interface FundPayment {
  on: boolean;
  fundId: string;
  /** What was typed; null while the amount is the suggested one. */
  amount: string | null;
}

export const NO_FUND_PAYMENT: FundPayment = { on: false, fundId: '', amount: null };

/**
 * How much to take out of a fund for a purchase: whole hundreds, never more than the purchase or
 * than the fund holds. Under 100 there is nothing to round to, so it is the full amount.
 */
export function suggestedWithdrawal(purchase: number, held: number): number {
  const most = Math.max(0, Math.min(Math.abs(purchase), held));
  return most < 100 ? most : Math.floor(most / 100) * 100;
}

export function withdrawalAmount(payment: FundPayment, purchase: number, held: number): number | null {
  return payment.amount === null ? suggestedWithdrawal(purchase, held) : parseDecimalInput(payment.amount);
}

/** Every filter the Transactions page keeps in the URL (and remembers in sessionStorage). */
export const TRANSACTION_FILTER_KEYS = ['q', 'category', 'account', 'merchant', 'fund', 'type', 'min', 'max', 'year', 'month', 'tag', 'oneoff'] as const;

/**
 * Forget the Transactions page's remembered filters. `useUrlState` restores a remembered value
 * whenever its URL param is missing, so a link meant to show "Groceries in March" would otherwise
 * also pick up yesterday's account or search filter. Call before navigating with a fresh query.
 */
export function forgetTransactionFilters(): void {
  const prefix = 'budget-dashboard:/dashboard/transactions';
  TRANSACTION_FILTER_KEYS.forEach((key) => sessionStorage.removeItem(`${prefix}:${key}`));
}

/** URL of the Transactions page with exactly these filters (others at their defaults). `day` is one YYYY-MM-DD. */
export function transactionsUrl(filters: Partial<Record<(typeof TRANSACTION_FILTER_KEYS)[number] | 'day', string>>): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const query = params.toString();
  return query ? `/dashboard/transactions?${query}` : '/dashboard/transactions';
}

/** Local calendar date as YYYY-MM-DD (transaction dates are plain dates, no time zone). */
export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** The other way round: YYYY-MM-DD as local midnight, so it never shows as the day before. */
export function localDate(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** Consecutive runs of the same date, in list order (the list is already newest first). */
export function groupByDay<T extends { date: string }>(items: T[]): { date: string; items: T[] }[] {
  const groups: { date: string; items: T[] }[] = [];
  for (const item of items) {
    const date = item.date.slice(0, 10);
    const last = groups[groups.length - 1];
    if (last && last.date === date) last.items.push(item);
    else groups.push({ date, items: [item] });
  }
  return groups;
}

/** React Query key of the description index (suggestions in the transaction dialog). */
export const DESCRIPTION_INDEX_KEY = ['transactions', 'description-index'] as const;
