import { useState } from 'react';
import { Link } from 'react-router-dom';

import { LineRows, type LineRow } from '@/components/data/LineRows';
import { MERCHANTS_PATH } from '@/components/layout/nav-config';
import { useUser } from '@/contexts/user-context';
import type { YearlyMerchant, YearlyTag } from '@/lib/api/types';
import { formatMoneyWhole } from '@/lib/currency';
import { pluralKey } from '@/lib/i18n/plural';
import { cn } from '@/lib/utils';
import { forgetTransactionFilters, merchantUrl, transactionsUrl } from '@/pages/dashboard/transactions/helpers';
import { Section, ShowAllButton } from './Section';

const SHOWN = 6;

interface TagsAndMerchantsProps {
  year: number;
  tags: YearlyTag[];
  merchants: YearlyMerchant[];
  currency: string;
}

/** What trips and other tags cost, next to where the most was spent. A side with nothing is left out. */
export function TagsAndMerchants({ year, tags, merchants, currency }: TagsAndMerchantsProps) {
  const { t, locale } = useUser();
  const [allTags, setAllTags] = useState(false);

  const largestTag = tags[0]?.total ?? 0;
  const tagRows: LineRow[] = (allTags ? tags : tags.slice(0, SHOWN)).map((tag) => ({
    key: String(tag.tag_id),
    label: tag.name,
    detail: t(pluralKey(locale, tag.count, 'pages.transactions.count'), { count: tag.count }),
    amount: formatMoneyWhole(tag.total, currency),
    ratio: largestTag > 0 ? tag.total / largestTag : 0,
    href: transactionsUrl({ year: String(year), tag: String(tag.tag_id) }),
    onNavigate: forgetTransactionFilters,
  }));
  const largestMerchant = merchants[0]?.total ?? 0;
  const merchantRows: LineRow[] = merchants.map((merchant) => ({
    key: merchant.name,
    label: merchant.name,
    detail: t(pluralKey(locale, merchant.count, 'pages.yearlyAnalytics.purchases'), { count: merchant.count }),
    amount: formatMoneyWhole(merchant.total, currency),
    ratio: largestMerchant > 0 ? merchant.total / largestMerchant : 0,
    href: merchantUrl(merchant.name),
  }));

  return (
    <div className={cn('grid gap-x-14 gap-y-14', tags.length > 0 && merchants.length > 0 && 'lg:grid-cols-2')}>
      {tags.length > 0 && (
        <Section id="yearly-tags" title={t('pages.yearlyAnalytics.tags')}>
          <LineRows rows={tagRows} />
          {tags.length > SHOWN && (
            <ShowAllButton
              expanded={allTags}
              onClick={() => setAllTags((open) => !open)}
              showAll={t('pages.yearlyAnalytics.showAll', { count: tags.length })}
              showFewer={t('pages.yearlyAnalytics.showFewer')}
            />
          )}
        </Section>
      )}
      {merchants.length > 0 && (
        <Section
          id="yearly-merchants"
          title={t('pages.yearlyAnalytics.topMerchants')}
          aside={(
            <Link to={MERCHANTS_PATH} className="rounded-sm py-2 text-[0.8125rem] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t('pages.overview.viewAll')}
            </Link>
          )}
        >
          <LineRows rows={merchantRows} />
        </Section>
      )}
    </div>
  );
}
