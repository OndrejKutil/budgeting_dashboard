import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';

import { MetricGrid, type Metric } from '@/components/data/MetricGrid';
import { BackLink } from '@/components/import/ImportNav';
import { TRANSACTIONS_PATH } from '@/components/layout/nav-config';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUser } from '@/contexts/user-context';
import { accountsApi, merchantsApi } from '@/lib/api/endpoints';
import type { MerchantDetail } from '@/lib/api/types';
import { formatMoney, formatMoneyParts, formatMoneyWhole } from '@/lib/currency';
import { MonthBars } from './merchants/MonthBars';
import { RenameMerchantDialog } from './merchants/RenameMerchantDialog';
import { currencySymbol, merchantUrl } from './transactions/helpers';

function SectionTitle({ id, title, detail }: { id: string; title: string; detail?: ReactNode }) {
  return (
    <div className="border-b border-foreground/30 pb-2.5">
      <h2 id={id} className="inline text-[1.125rem] font-medium tracking-[-0.01em]">{title}</h2>
      {detail && <span className="ml-2.5 text-[0.8125rem] text-muted-foreground">{detail}</span>}
    </div>
  );
}

function MerchantSkeleton() {
  return (
    <div className="space-y-10" aria-hidden="true">
      <Skeleton className="h-8 w-48" />
      <div className="grid gap-x-8 gap-y-6 sm:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="space-y-3 border-t border-border pt-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-10 w-40" />
            <Skeleton className="h-4 w-28" />
          </div>
        ))}
      </div>
      <div>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-6 h-[13.25rem] w-full" />
      </div>
      <div>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-6 h-40 w-full" />
      </div>
    </div>
  );
}

function MerchantFigures({ merchant, currency }: { merchant: MerchantDetail; currency: string }) {
  const { t, formatNumber } = useUser();
  const isThisYear = merchant.year === new Date().getFullYear();
  const { share_of_spending: share, purchases_per_month: perMonth, average_purchase: average, average_purchase_last_year: before } = merchant;

  const metrics: Metric[] = [
    {
      key: 'spent',
      label: t('pages.merchants.spentIn', { year: merchant.year }),
      value: merchant.spent,
      parts: formatMoneyParts(merchant.spent, currency),
      note: share !== null && t('pages.merchants.shareOfSpending', {
        share: formatNumber(share / 100, { style: 'percent', maximumFractionDigits: 1 }),
      }),
    },
    {
      key: 'purchases',
      label: t('pages.merchants.purchases'),
      value: merchant.purchases,
      parts: [{ type: 'integer', value: formatNumber(merchant.purchases) }],
      note: merchant.purchases > 0 && (
        perMonth < 1
          ? t('pages.merchants.perMonthLess')
          : t('pages.merchants.perMonth', { count: formatNumber(perMonth, { maximumFractionDigits: 0 }) })
      ),
    },
    {
      key: 'average',
      label: t('pages.merchants.averagePurchase'),
      value: average ?? 0,
      parts: average === null ? [{ type: 'literal', value: '–' }] : formatMoneyParts(average, currency),
      note: before !== null && (
        <SensitiveValue>
          {isThisYear
            ? t('pages.merchants.lastYear', { amount: formatMoneyWhole(before, currency) })
            : t('pages.merchants.inYear', { amount: formatMoneyWhole(before, currency), year: merchant.year - 1 })}
        </SensitiveValue>
      ),
    },
  ];
  return <MetricGrid metrics={metrics} size="lg" className="sm:grid-cols-3" formatAmount={(value) => formatMoneyWhole(value, currency)} />;
}

function LatestPurchases({ merchant }: { merchant: MerchantDetail }) {
  const { t, formatDate, formatNumber } = useUser();
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: async () => (await accountsApi.getAll()).data || [],
  });
  const thisYear = String(new Date().getFullYear());

  return (
    <section aria-labelledby="merchant-latest">
      <SectionTitle
        id="merchant-latest"
        title={t('pages.merchants.latest')}
        detail={t('pages.merchants.latestCount', {
          shown: formatNumber(merchant.latest.length),
          total: formatNumber(Math.max(merchant.purchases, merchant.latest.length)),
        })}
      />
      <Table>
        <TableHeader className="[&_th]:pt-3.5">
          <TableRow className="hover:bg-transparent">
            <TableHead className="sm:w-[15%]">{t('common.date')}</TableHead>
            <TableHead className="sm:w-[45%]">{t('pages.merchants.note')}</TableHead>
            <TableHead className="hidden sm:table-cell sm:w-[25%]">{t('common.account')}</TableHead>
            <TableHead className="text-right">{t('common.amount')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {merchant.latest.map((purchase) => {
            const account = accounts.find((a) => a.accounts_id_pk === purchase.account_id_fk);
            return (
              <TableRow key={purchase.id_pk}>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {formatDate(`${purchase.date.slice(0, 10)}T12:00:00`, {
                    day: 'numeric',
                    month: 'short',
                    ...(purchase.date.startsWith(thisYear) ? {} : { year: 'numeric' }),
                  })}
                </TableCell>
                <TableCell>{purchase.notes}</TableCell>
                <TableCell className="hidden text-muted-foreground sm:table-cell">{account?.account_name}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums text-destructive">
                  <SensitiveValue>−{formatMoney(Math.abs(purchase.amount), account?.currency || 'CZK')}</SensitiveValue>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}

/** /dashboard/merchants/:name: what was spent at one merchant, and its other spellings. */
export default function MerchantPage() {
  const { name = '' } = useParams();
  const navigate = useNavigate();
  const { t, formatNumber, currency } = useUser();
  const [renaming, setRenaming] = useState(false);

  const { data: merchant, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['merchants', 'detail', name, currency],
    queryFn: () => merchantsApi.getOne(name, currency),
  });

  const now = new Date();
  return (
    <div>
      <BackLink to={TRANSACTIONS_PATH} label={t('nav.transactions')} />
      {isLoading ? (
        <MerchantSkeleton />
      ) : error || !merchant ? (
        <QueryErrorState
          variant="page"
          title={t('pages.merchants.loadFailed')}
          error={error}
          fallback={t('common.unknownError')}
          onRetry={() => refetch()}
          retrying={isFetching}
        />
      ) : (
        <div className="space-y-10">
          <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3.5 gap-y-1">
              <h1 className="min-w-0 break-words text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">
                {merchant.name}
              </h1>
              {merchant.usual_category && (
                <span className="text-sm text-muted-foreground">
                  {t('pages.merchants.usually', { category: merchant.usual_category })}
                </span>
              )}
            </div>
            <Button variant="outline" className="h-11 px-[1.125rem]" onClick={() => setRenaming(true)}>
              {t('pages.merchants.renameOrMerge')}
            </Button>
          </header>

          <MerchantFigures merchant={merchant} currency={currency} />

          <section aria-labelledby="merchant-months" className="space-y-6">
            <SectionTitle
              id="merchant-months"
              title={t('pages.merchants.byMonth')}
              detail={`${merchant.year}, ${currencySymbol(currency)}`}
            />
            <MonthBars
              months={merchant.months}
              currency={currency}
              currentMonth={merchant.year === now.getFullYear() ? now.getMonth() + 1 : null}
              ariaLabel={t('pages.merchants.byMonth')}
            />
          </section>

          {merchant.latest.length > 0 && <LatestPurchases merchant={merchant} />}

          {merchant.aliases.length > 0 && (
            <section aria-labelledby="merchant-aliases">
              <SectionTitle
                id="merchant-aliases"
                title={t('pages.merchants.alsoWrittenAs')}
                detail={formatNumber(merchant.aliases.length)}
              />
              <p className="pt-3.5 text-[0.9375rem] leading-relaxed text-muted-foreground">{merchant.aliases.join(' · ')}</p>
            </section>
          )}
        </div>
      )}
      {merchant && (
        <RenameMerchantDialog
          name={merchant.name}
          open={renaming}
          onClose={() => setRenaming(false)}
          onRenamed={(newName) => {
            setRenaming(false);
            navigate(merchantUrl(newName), { replace: true });
          }}
        />
      )}
    </div>
  );
}
