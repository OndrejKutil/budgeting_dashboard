import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useUser } from '@/contexts/user-context';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useUrlState } from '@/hooks/use-url-state';
import type { InvestmentSpan } from '@/lib/api/types';
import { SUPPORTED_CURRENCIES } from '@/lib/currency';
import { isSpan, isTab, type Tab } from './helpers';

const DEFAULT_SPAN: InvestmentSpan = '1y';

/** What the page shows, kept in the URL: the tab, the period and the currency. */
export function useInvestmentView() {
  const { currency: userCurrency } = useUser();
  const [searchParams] = useSearchParams();
  const [spanParam, setSpan] = useUrlState<string>('span', DEFAULT_SPAN);
  // Only for this page: never written to the profile.
  const [currencyParam, setCurrencyParam] = useUrlState<string>('currency', '');

  // Modeling was called What if; old links keep working.
  const rawTab = searchParams.get('tab');
  const tabParam = rawTab === 'whatif' ? 'modeling' : rawTab;
  // Benchmarks, past crashes and Modeling: only for accounts allowed to see licensed market prices.
  const { enabled: marketData, isLoading: marketDataLoading } = useFeatureFlag('market_data');
  const asked: Tab = isTab(tabParam) ? tabParam : 'overview';
  const tab: Tab = asked === 'modeling' && !marketData && !marketDataLoading ? 'overview' : asked;

  /** Link to a tab (or to "What to buy next") that keeps the period and the currency. */
  const linkTo = useCallback(
    (target: Tab, view?: 'buy') => {
      const params = new URLSearchParams(searchParams);
      params.delete('tab');
      params.delete('view');
      if (target !== 'overview') params.set('tab', target);
      if (view) params.set('view', view);
      return { search: params.toString() };
    },
    [searchParams],
  );

  return {
    tab,
    marketData,
    whatToBuy: tab === 'holdings' && searchParams.get('view') === 'buy',
    linkTo,
    span: isSpan(spanParam) ? spanParam : DEFAULT_SPAN,
    setSpan,
    currency: (SUPPORTED_CURRENCIES as readonly string[]).includes(currencyParam) ? currencyParam : userCurrency,
    setCurrency: (value: string) => setCurrencyParam(value === userCurrency ? '' : value),
  };
}

export type InvestmentView = ReturnType<typeof useInvestmentView>;
