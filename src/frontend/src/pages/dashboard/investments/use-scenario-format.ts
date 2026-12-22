import { useMemo } from 'react';
import { useUser } from '@/contexts/user-context';
import { formatMoneyParts, formatMoneyWhole } from '@/lib/currency';
import { pluralForm } from '@/lib/i18n/plural';

const minus = (text: string) => text.replace('-', '−');

/** Number formats shared by the forecast and what-if tabs, for amounts in one currency. */
export function useScenarioFormat(currency: string) {
  const { t, locale, formatNumber } = useUser();

  return useMemo(() => {
    const plural = (base: 'yearCount' | 'compareIntro', count: number, params?: Record<string, string>) => {
      return t(`pages.investmentScenarios.${base}${pluralForm(locale, count)}`, { count, ...params });
    };
    const signed = (value: number, text: string) => (value > 0 ? `+${text}` : minus(text));

    return {
      plural,
      symbol: formatMoneyParts(0, currency).find((part) => part.type === 'currency')?.value ?? currency,
      money: (value: number) => minus(formatMoneyWhole(value, currency)),
      /** The number alone, grouped the way the currency is written. */
      amount: (value: number) => minus(formatMoneyParts(value, currency)
        .filter((part) => part.type !== 'currency' && part.type !== 'literal').map((part) => part.value).join('')),
      percent: (share: number, digits = 0) =>
        formatNumber(share, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }),
      percentChange: (share: number, digits = 0) =>
        signed(share, formatNumber(share, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits })),
      axis: (value: number) =>
        value === 0 ? '0' : formatNumber(value, { notation: 'compact', maximumFractionDigits: 2 }),
    };
  }, [t, locale, formatNumber, currency]);
}
