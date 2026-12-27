import { useState } from 'react';
import { Link } from 'react-router-dom';

import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { TextTabs } from '@/components/data/TextTabs';
import { useUser } from '@/contexts/user-context';
import type { YearlyCategory } from '@/lib/api/types';
import { formatMoneyBare, formatMoneyParts } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { forgetTransactionFilters, transactionsUrl } from '@/pages/dashboard/transactions/helpers';
import { Section, ShowAllButton } from './Section';

const SHOWN = 8;

const GRID = 'grid items-center gap-x-3 sm:gap-x-6';
const COMPARED = 'grid-cols-[minmax(0,1fr)_auto_4.875rem] sm:grid-cols-[minmax(0,1.1fr)_minmax(0,2.6fr)_5.5rem_5.5rem_5.75rem]';
const ALONE = 'grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1.1fr)_minmax(0,2.6fr)_5.5rem]';
/** On a phone the bar takes a line of its own under the text. */
const BAR = 'order-last col-span-full sm:order-none sm:col-span-1';

interface SpendingChangesProps {
  year: number;
  /** The year compared with; null when there is none, and then this is a plain ranking. */
  previousYear: number | null;
  categories: YearlyCategory[];
  currency: string;
}

/** Every expense category this year (bar) against the same part of last year (amber tick). */
export function SpendingChanges({ year, previousYear, categories, currency }: SpendingChangesProps) {
  const { t } = useUser();
  const [sort, setSort] = useState<'change' | 'amount'>('change');
  const [showAll, setShowAll] = useState(false);

  const compared = previousYear !== null;
  const change = (category: YearlyCategory) => category.total - (category.previous ?? 0);
  const sorted = compared && sort === 'change'
    ? [...categories].sort((a, b) => Math.abs(change(b)) - Math.abs(change(a)))
    : categories;
  const rows = showAll ? sorted : sorted.slice(0, SHOWN);
  const largest = Math.max(1, ...categories.flatMap((category) => [category.total, category.previous ?? 0]));
  const position = (value: number) => `${(Math.max(0, value) / largest) * 98}%`;

  const bare = (value: number) => formatMoneyBare(value, currency);
  const signed = (value: number) =>
    Math.abs(value) < 0.5 ? bare(0) : `${value > 0 ? '+' : '−'}${bare(Math.abs(value))}`;
  const symbol = formatMoneyParts(0, currency).find((part) => part.type === 'currency')?.value ?? currency;

  return (
    <Section
      id="yearly-changes"
      title={t(compared ? 'pages.yearlyAnalytics.changes' : 'pages.yearlyAnalytics.spending')}
      aside={compared && (
        <TextTabs
          label={t('pages.yearlyAnalytics.sortBy')}
          value={sort}
          onChange={setSort}
          options={[
            { value: 'change', label: t('pages.yearlyAnalytics.biggestChange') },
            { value: 'amount', label: t('pages.yearlyAnalytics.biggestAmount') },
          ]}
        />
      )}
    >
      {categories.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">{t('pages.monthlyAnalytics.noExpenseData')}</p>
      ) : (
        <>
          {compared && (
            <div aria-hidden="true" className={cn(GRID, COMPARED, 'py-2.5 text-[0.8125rem] text-muted-foreground')}>
              <span className="hidden sm:block" />
              <span className={cn(BAR, 'flex gap-5')}>
                <span className="flex items-center gap-2"><i className="h-1 w-4 rounded-full bg-foreground/85" />{year}</span>
                <span className="flex items-center gap-2"><i className="h-3.5 w-[0.1875rem] rounded-full bg-primary" />{previousYear}</span>
              </span>
              <span className="hidden text-right sm:block">{year}, {symbol}</span>
              <span className="hidden text-right sm:block">{previousYear}, {symbol}</span>
              <span className="hidden text-right sm:block">{t('pages.yearlyAnalytics.change')}</span>
            </div>
          )}
          <ul>
            {rows.map((category) => {
              const className = cn(GRID, compared ? COMPARED : ALONE, 'gap-y-1 py-3 text-[0.9375rem]');
              const content = (
                <>
                  <span className="min-w-0 truncate underline-offset-4 decoration-foreground/40 group-hover:underline" title={category.name}>{category.name}</span>
                  <span aria-hidden="true" className={cn(BAR, 'relative h-4')}>
                    <i className="absolute left-0 top-1.5 h-1 rounded-full bg-foreground/85" style={{ width: position(category.total) }} />
                    {compared && (
                      <i className="absolute top-px h-3.5 w-[0.1875rem] rounded-full bg-primary" style={{ left: position(category.previous ?? 0) }} />
                    )}
                  </span>
                  <span className="whitespace-nowrap text-right tabular-nums"><SensitiveValue>{bare(category.total)}</SensitiveValue></span>
                  {compared && (
                    <>
                      <span className="hidden whitespace-nowrap text-right tabular-nums text-muted-foreground sm:block">
                        <SensitiveValue>{bare(category.previous ?? 0)}</SensitiveValue>
                      </span>
                      <span className="whitespace-nowrap text-right tabular-nums"><SensitiveValue>{signed(change(category))}</SensitiveValue></span>
                    </>
                  )}
                </>
              );
              return (
                <li key={category.category_id ?? category.name} className="border-t border-border first:border-t-0 sm:first:border-t">
                  {category.category_id === null ? (
                    <div className={className}>{content}</div>
                  ) : (
                    <Link
                      to={transactionsUrl({ year: String(year), category: String(category.category_id) })}
                      onClick={forgetTransactionFilters}
                      className={cn(className, 'group rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
                    >
                      {content}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
          {categories.length > SHOWN && (
            <div className="border-t border-border">
              <ShowAllButton
                expanded={showAll}
                onClick={() => setShowAll((open) => !open)}
                showAll={t('pages.yearlyAnalytics.showAll', { count: categories.length })}
                showFewer={t('pages.yearlyAnalytics.showFewer')}
              />
            </div>
          )}
        </>
      )}
    </Section>
  );
}
