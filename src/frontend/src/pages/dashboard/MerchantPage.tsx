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
import type { MerchantDetail, MerchantKind } from '@/lib/api/types';
import { formatMoney, formatMoneyParts, formatMoneyWhole } from '@/lib/currency';
import { MonthBars } from './merchants/MonthBars';
import { cn } from '@/lib/utils';
import { RenameMerchantDialog } from './merchants/RenameMerchantDialog';
import { currencySymbol, merchantUrl } from './transactions/helpers';

const KINDS: MerchantKind[] = ['spent', 'received', 'invested'];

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

const KIND_TONE = { spent: undefined, received: 'positive', invested: undefined } as const;
const KIND_BAR = { spent: 'bg-foreground/35', received: 'bg-success', invested: 'bg-[hsl(var(--chart-investment))]' } as const;
const KIND_TEXT = { spent: 'text-destructive', received: 'text-success', invested: 'text-[hsl(var(--chart-investment))]' } as const;

/** The kinds of money this merchant has in the page's year, in a fixed order. */
function kindsOf(merchant: MerchantDetail): MerchantKind[] {
  return KINDS.filter((kind) => merchant[kind] !== null);
}

function MerchantFigures({ merchant, currency }: { merchant: MerchantDetail; currency: string }) {
  const { t, formatNumber } = useUser();
  const kinds = kindsOf(merchant);
  const percent = (share: number) => formatNumber(share / 100, { style: 'percent', maximumFractionDigits: 1 });
  const perMonth = (count: number, rate: number) => count > 0 && (
    rate < 1 ? t('pages.merchants.perMonthLess') : t('pages.merchants.perMonth', { count: formatNumber(rate, { maximumFractionDigits: 0 }) })
  );
  const money = (value: number) => ({ value, parts: formatMoneyParts(value, currency) });
  const shareNote = (kind: MerchantKind, share: number | null) => share !== null && t(
    kind === 'spent' ? 'pages.merchants.shareOfSpending' : kind === 'received' ? 'pages.merchants.shareOfIncome' : 'pages.merchants.shareOfInvested',
    { share: percent(share) },
  );
  const totalLabel = {
    spent: t('pages.merchants.spentIn', { year: merchant.year }),
    received: t('pages.merchants.receivedIn', { year: merchant.year }),
    invested: t('pages.merchants.investedIn', { year: merchant.year }),
  };

  let metrics: Metric[];
  if (kinds.length === 1) {
    // One kind: its total, how often, and the average, like the page always had for spending.
    const kind = kinds[0];
    const f = merchant[kind]!;
    const before = f.average_last_year;
    const isThisYear = merchant.year === new Date().getFullYear();
    metrics = [
      { key: 'total', label: totalLabel[kind], ...money(f.total), tone: KIND_TONE[kind], note: shareNote(kind, f.share) },
      {
        key: 'count',
        label: t(kind === 'spent' ? 'pages.merchants.purchases' : kind === 'received' ? 'pages.merchants.payments' : 'pages.merchants.transfers'),
        value: f.count,
        parts: [{ type: 'integer', value: formatNumber(f.count) }],
        note: perMonth(f.count, f.per_month),
      },
      {
        key: 'average',
        label: t(kind === 'spent' ? 'pages.merchants.averagePurchase' : kind === 'received' ? 'pages.merchants.averagePayment' : 'pages.merchants.averageTransfer'),
        value: f.average ?? 0,
        parts: f.average === null ? [{ type: 'literal', value: '–' }] : formatMoneyParts(f.average, currency),
        note: before !== null && (
          <SensitiveValue>
            {isThisYear
              ? t('pages.merchants.lastYear', { amount: formatMoneyWhole(before, currency) })
              : t('pages.merchants.inYear', { amount: formatMoneyWhole(before, currency), year: merchant.year - 1 })}
          </SensitiveValue>
        ),
      },
    ];
  } else {
    // Several kinds side by side, never added into one number; only received minus spent gets a Net.
    metrics = kinds.map((kind) => {
      const f = merchant[kind]!;
      return {
        key: kind,
        label: totalLabel[kind],
        ...money(f.total),
        tone: KIND_TONE[kind],
        note: shareNote(kind, f.share) || perMonth(f.count, f.per_month),
      };
    });
    if (merchant.net !== null) {
      metrics.push({
        key: 'net',
        label: t('pages.merchants.net'),
        ...money(merchant.net),
        note: t(merchant.net >= 0 ? 'pages.merchants.netReceived' : 'pages.merchants.netSpent'),
      });
    }
  }
  const columns = metrics.length >= 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : metrics.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3';
  return <MetricGrid metrics={metrics} size="lg" className={columns} formatAmount={(value) => formatMoneyWhole(value, currency)} />;
}

function LatestPurchases({ merchant }: { merchant: MerchantDetail }) {
  const { t, formatDate, formatNumber } = useUser();
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: async () => (await accountsApi.getAll()).data || [],
  });
  const thisYear = String(new Date().getFullYear());
  const totalCount = KINDS.reduce((sum, kind) => sum + (merchant[kind]?.count ?? 0), 0);

  return (
    <section aria-labelledby="merchant-latest">
      <SectionTitle
        id="merchant-latest"
        title={t('pages.merchants.latest')}
        detail={t('pages.merchants.latestCount', {
          shown: formatNumber(merchant.latest.length),
          total: formatNumber(Math.max(totalCount, merchant.latest.length)),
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
          {merchant.latest.map(({ kind, transaction: purchase }) => {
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
                <TableCell className={cn('whitespace-nowrap text-right tabular-nums', KIND_TEXT[kind])}>
                  <SensitiveValue>
                    {purchase.amount < 0 ? '−' : '+'}{formatMoney(Math.abs(purchase.amount), account?.currency || 'CZK')}
                  </SensitiveValue>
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
  const barSeries = merchant ? kindsOf(merchant).map((kind) => ({ key: kind, className: KIND_BAR[kind], label: t(`pages.merchants.${kind}`) })) : [];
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
              series={barSeries}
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
