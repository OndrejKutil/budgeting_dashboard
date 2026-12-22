import { useMemo } from 'react';
import { useUser } from '@/contexts/user-context';
import { formatMoneyParts, formatMoneyWhole } from '@/lib/currency';

const minus = (text: string) => text.replace('-', '−');

/** Number formats shared by the forecast and what-if tabs, for amounts in one currency. */
export function useScenarioFormat(currency: string) {
  const { t, locale, formatNumber } = useUser();

  return useMemo(() => {
    const plural = (base: 'yearCount' | 'aboutMonths' | 'aboutYears' | 'compareIntro', count: number, params?: Record<string, string>) => {
      const form = { one: 'One', few: 'Few' }[new Intl.PluralRules(locale).select(count) as string] ?? 'Many';
      return t(`pages.investmentScenarios.${base}${form as 'One'}`, { count, ...params });
    };
    const signed = (value: number, text: string) => (value > 0 ? `+${text}` : minus(text));

    return {
      plural,
      symbol: formatMoneyParts(0, currency).find((part) => part.type === 'currency')?.value ?? currency,
      money: (value: number) => minus(formatMoneyWhole(value, currency)),
      moneyChange: (value: number) => signed(value, formatMoneyWhole(value, currency)),
      /** The number alone, grouped the way the currency is written. */
      amount: (value: number) => minus(formatMoneyParts(value, currency)
        .filter((part) => part.type !== 'currency' && part.type !== 'literal').map((part) => part.value).join('')),
      percent: (share: number, digits = 0) =>
        formatNumber(share, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }),
      percentChange: (share: number, digits = 0) =>
        signed(share, formatNumber(share, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits })),
      points: (value: number) => t('pages.investmentScenarios.points', {
        value: signed(value, formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 })),
      }),
      axis: (value: number) =>
        value === 0 ? '0' : formatNumber(value, { notation: 'compact', maximumFractionDigits: 2 }),
      /** "About 6 months", "About 5½ years". */
      duration: (months: number) => {
        if (months < 18) return plural('aboutMonths', Math.max(1, Math.round(months)));
        const halves = Math.round(months / 6);
        return halves % 2 === 0
          ? plural('aboutYears', halves / 2)
          : t('pages.investmentScenarios.aboutYearsHalf', { count: `${(halves - 1) / 2}½` });
      },
    };
  }, [t, locale, formatNumber, currency]);
}
