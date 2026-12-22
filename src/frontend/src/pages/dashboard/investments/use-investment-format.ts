import { useMemo } from 'react';
import { useUser } from '@/contexts/user-context';
import { formatMoneyCompact, formatMoneyParts } from '@/lib/currency';

const MINUS = '−';
const DASH: Intl.NumberFormatPart[] = [{ type: 'literal', value: '–' }];
const join = (parts: Intl.NumberFormatPart[]) => parts.map((part) => part.value).join('');
const withMinus = (parts: Intl.NumberFormatPart[]) =>
  parts.map((part) => (part.type === 'minusSign' ? { ...part, value: MINUS } : part));

/** Amounts in the currency the page is shown in (not always the profile's) and percentages. */
export function useInvestmentFormat(currency: string) {
  const { locale } = useUser();
  return useMemo(() => {
    // Less than half a unit rounds to zero, which must not carry a sign.
    const whole = (value: number) => (Math.abs(value) < 0.5 ? 0 : value);
    const moneyParts = (value: number) => withMinus(formatMoneyParts(whole(value), currency, 0));
    const money = (value: number) => join(moneyParts(value));

    const percentParts = (fraction: number, options?: Intl.NumberFormatOptions) =>
      withMinus(
        new Intl.NumberFormat(locale, {
          style: 'percent',
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
          ...options,
        }).formatToParts(Math.abs(fraction) < 0.0005 ? 0 : fraction),
      );

    return {
      moneyParts,
      money,
      signedMoney: (value: number) => `${whole(value) > 0 ? '+' : ''}${money(value)}`,
      axisMoney: (value: number) => formatMoneyCompact(value, currency, locale).replace('-', MINUS),
      /** 0.122 → "12.2%" */
      percent: (fraction: number) => join(percentParts(fraction)),
      /** 0.122 → "+12.2%" */
      signedPercent: (fraction: number) => join(percentParts(fraction, { signDisplay: 'exceptZero' })),
      /** 30 → "30%", 12.5 → "12.5%" */
      target: (percent: number) => join(percentParts(percent / 100, { minimumFractionDigits: 0, maximumFractionDigits: 2 })),
      axisPercent: (fraction: number) => join(percentParts(fraction, { minimumFractionDigits: 0 })),
      /** For a big figure; the percent sign is drawn small, like a currency symbol. */
      rateParts: (fraction: number | null, signed = false) =>
        fraction === null
          ? DASH
          : percentParts(fraction, signed ? { signDisplay: 'exceptZero' } : undefined).map((part) =>
              part.type === 'percentSign' ? { ...part, type: 'currency' as const } : part,
            ),
      ratio: (value: number) =>
        join(withMinus(new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).formatToParts(value))),
      symbol: formatMoneyParts(0, currency).find((part) => part.type === 'currency')?.value ?? currency,
    };
  }, [currency, locale]);
}

export type InvestmentFormat = ReturnType<typeof useInvestmentFormat>;
