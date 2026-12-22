/**
 * Currency formatting utility.
 *
 * Each currency is formatted with its canonical locale so the number style
 * looks natural (e.g. EUR always uses German grouping/decimal conventions,
 * CZK uses Czech, USD uses US English) regardless of the user's app locale.
 *
 * Used for:
 *  - Account card balances  → formatMoney(amount, account.currency)
 *  - Transaction row amounts → formatMoney(amount, account.currency)
 *  - Dashboard totals       → formatMoney(amount, userCurrency)  (via UserContext.formatCurrency wrapper)
 */

// Currencies the app supports account-wide (see the currency Select in AccountsPage.tsx).
// CURRENCY_FLAG/CURRENCY_LOCALE below should stay in sync with this set.
export const SUPPORTED_CURRENCIES = ['AUD', 'CAD', 'CHF', 'CZK', 'EUR', 'GBP', 'PLN', 'USD'] as const;

const CURRENCY_FLAG: Record<string, string> = {
  AUD: '🇦🇺',
  CAD: '🇨🇦',
  CHF: '🇨🇭',
  CZK: '🇨🇿',
  EUR: '🇪🇺',
  GBP: '🇬🇧',
  PLN: '🇵🇱',
  USD: '🇺🇸',
};

export function getCurrencyFlag(currency?: string | null): string {
  return currency ? (CURRENCY_FLAG[currency] ?? currency) : '';
}

const CURRENCY_LOCALE: Record<string, string> = {
  AUD: 'en-AU',
  CAD: 'en-CA',
  CHF: 'de-CH',
  CZK: 'cs-CZ',
  EUR: 'de-DE',
  GBP: 'en-GB',
  PLN: 'pl-PL',
  USD: 'en-US',
};

/**
 * Short form for chart axis ticks: "12,5 tis. Kč" instead of "12 500,00 Kč".
 *
 * A tick only has to say roughly where you are on the scale, and full-precision
 * amounts either overlap each other or force the plot to give up its width. Exact
 * figures stay in tooltips, tables and KPIs.
 */
export function formatMoneyCompact(amount: number, currency: string, displayLocale?: string): string {
  const currencyLocale = CURRENCY_LOCALE[currency] ?? 'en-US';
  // Compact notation spells out words ("120K" / "120 tis."), so the number follows the app's
  // language; only the symbol and its side come from the currency's own locale.
  const number = new Intl.NumberFormat(displayLocale ?? currencyLocale, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(Math.abs(amount));
  const parts = new Intl.NumberFormat(currencyLocale, { style: 'currency', currency }).formatToParts(1);
  const symbol = parts.find((part) => part.type === 'currency')?.value ?? currency;
  const symbolFirst =
    parts.findIndex((part) => part.type === 'currency') < parts.findIndex((part) => part.type === 'integer');
  const sign = amount < 0 ? '-' : '';
  return symbolFirst ? `${sign}${symbol}${number}` : `${sign}${number} ${symbol}`;
}

export function formatMoney(amount: number, currency: string): string {
  const locale = CURRENCY_LOCALE[currency] ?? 'en-US';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/**
 * formatMoney split into Intl parts (so the currency symbol can be styled separately), with a
 * configurable number of fraction digits. The Overview shows whole amounts: 0 digits.
 */
export function formatMoneyParts(amount: number, currency: string, fractionDigits = 0): Intl.NumberFormatPart[] {
  const locale = CURRENCY_LOCALE[currency] ?? 'en-US';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).formatToParts(amount);
}

/** formatMoney without decimals, for headline-level figures. */
export function formatMoneyWhole(amount: number, currency: string): string {
  return formatMoneyParts(amount, currency, 0).map((part) => part.value).join('');
}

/** formatMoney with decimals only when there are any, for amounts inside a sentence. */
export function formatMoneyShort(amount: number, currency: string): string {
  return Number.isInteger(amount) ? formatMoneyWhole(amount, currency) : formatMoney(amount, currency);
}

/**
 * One end of a range ("8 900 to 10 900"): the currency symbol is left out where it would follow
 * the number, and kept where it comes first ("$890 to $1,090").
 */
export function formatMoneyBare(amount: number, currency: string): string {
  const parts = formatMoneyParts(amount, currency, 0);
  if (parts[parts.length - 1]?.type !== 'currency') return formatMoneyWhole(amount, currency);
  return parts.slice(0, -1).map((part) => part.value).join('').trim();
}

/**
 * formatMoney for an amount whose currency comes from outside the app's own set — a broker
 * position's quote currency, which is whatever its listing venue uses.
 *
 * Two things formatMoney can't survive here: a code Intl has no entry for (Trading212 quotes
 * LSE lines as "GBX", pence, which `style: 'currency'` rejects) and a null code, meaning the
 * currency genuinely isn't known. Both degrade to the bare number — plus the raw code when
 * there is one — rather than throwing inside a table row.
 */
export function formatMoneyForeign(amount: number, currency?: string | null): string {
  if (currency) {
    try {
      return formatMoney(amount, currency);
    } catch {
      // Unknown to Intl — fall through to the bare-number form below.
    }
  }

  const locale = (currency && CURRENCY_LOCALE[currency]) || 'en-US';
  const number = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);

  return currency ? `${number} ${currency}` : number;
}
