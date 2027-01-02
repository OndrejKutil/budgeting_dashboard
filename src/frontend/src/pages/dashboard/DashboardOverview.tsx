import { useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { forgetTransactionFilters, transactionTitle, transactionsUrl } from '@/pages/dashboard/transactions/helpers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { OverviewSkeleton } from '@/components/skeletons';
import { PeriodNavigator } from '@/components/period/PeriodNavigator';
import { ComparisonLine, MetricGrid, type Metric } from '@/components/data/MetricGrid';
import { SplitBar, type SplitSegment } from '@/components/data/SplitBar';
import { LineRows, type LineRow } from '@/components/data/LineRows';
import { RowList, RowListItem } from '@/components/data/RowList';
import { FigureParts } from '@/components/data/FigureParts';
import { ChartLegend } from '@/components/data/ChartLegend';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { SeriesLineChart } from '@/components/data/SeriesLineChart';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import { accountsApi, analyticsApi, categoriesApi, summaryApi, transactionsApi } from '@/lib/api/endpoints';
import type { SummaryData, Transaction } from '@/lib/api/types';
import { TRANSACTIONS_PATH } from '@/components/layout/nav-config';
import type { OpenEditState } from '@/hooks/use-recurring-notifications';
import { formatMoney, formatMoneyParts, formatMoneyWhole } from '@/lib/currency';
import { useAvailableYears } from '@/hooks/use-available-years';
import { useOpenAddTransaction } from '@/hooks/use-add-transaction';
import { useUrlPeriod } from '@/hooks/use-url-state';
import { useIsMobile } from '@/hooks/use-mobile';
import { useTween } from '@/hooks/use-tween';
import { mixNumber, mixRecord, mixSeries } from '@/lib/tween';
import { cn } from '@/lib/utils';

const MAX_CATEGORY_ROWS = 5;
const LATEST_COUNT = 5;
/** Rows shown below the desktop breakpoint, where the page is a single long column. */
const LATEST_COUNT_COMPACT = 3;

const pad = (value: number) => String(value).padStart(2, '0');
const isoDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
/** Differences under half a unit disappear when amounts are shown whole. */
const isZero = (value: number) => Math.abs(value) < 0.5;
/** A value that displays as 0 is 0: no "-0", no red zero, no "0 short". */
const whole = (value: number) => (isZero(value) ? 0 : value);

const loadSummary = async (year: number, month: number, baseCurrency: string, fallbackMessage: string): Promise<SummaryData> => {
  const response = await summaryApi.get({
    start_date: `${year}-${pad(month)}-01`,
    end_date: isoDate(new Date(year, month, 0)),
    base_currency: baseCurrency,
  });
  if (response.success && response.data) {
    return response.data;
  }
  throw new Error(response.message || fallbackMessage);
};

/** What is drawn. Between two months it is a mix of both. */
interface Stage {
  data: SummaryData;
  /** How far the spending line reaches, as a day index. */
  reach: number;
}

const mixStage = (from: Stage, to: Stage, progress: number): Stage => {
  const previousTotals = new Map(from.data.expense_categories.map((category) => [category.name, category.total]));
  const mixPart = <T extends object>(before: T | null, after: T | null) =>
    before && after ? mixRecord(before, after, progress) : after;
  return {
    data: {
      ...mixRecord(from.data, to.data, progress),
      without_one_offs: mixPart(from.data.without_one_offs, to.data.without_one_offs),
      six_month_average: mixPart(from.data.six_month_average, to.data.six_month_average),
      expense_categories: to.data.expense_categories.map((category) => ({
        ...category,
        total: mixNumber(previousTotals.get(category.name) ?? 0, category.total, progress),
      })),
      daily_cumulative_expense: mixSeries(from.data.daily_cumulative_expense, to.data.daily_cumulative_expense, progress),
      average_daily_cumulative_expense:
        from.data.average_daily_cumulative_expense.length > 0 && to.data.average_daily_cumulative_expense.length > 0
          ? mixSeries(from.data.average_daily_cumulative_expense, to.data.average_daily_cumulative_expense, progress).slice(
              0,
              to.data.average_daily_cumulative_expense.length,
            )
          : to.data.average_daily_cumulative_expense,
    },
    reach: mixNumber(from.reach, to.reach, progress),
  };
};

const sectionTitle = 'text-[1.375rem] font-semibold tracking-[-0.02em]';
const quietLink =
  'text-[0.875rem] text-muted-foreground underline decoration-foreground/25 underline-offset-4 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default function DashboardOverview() {
  const { formatNumber, formatDate, formatMonth, t, currency } = useUser();
  const { isPrivacyMode } = usePrivacyMode();
  const queryClient = useQueryClient();
  const openAddTransaction = useOpenAddTransaction();
  const navigate = useNavigate();
  const openTransaction = (transaction: Transaction) => {
    const state: OpenEditState = { editTransaction: transaction };
    navigate(TRANSACTIONS_PATH, { state });
  };
  const { month, year, setPeriod } = useUrlPeriod();
  const years = useAvailableYears({ include: year });

  const now = useMemo(() => new Date(), []);
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthLong = formatMonth(month - 1, 'long');
  const monthYear = formatDate(new Date(year, month - 1, 1), { month: 'long', year: 'numeric' });

  const { data: loaded, isLoading, isPlaceholderData, error, refetch, isFetching } = useQuery<SummaryData>({
    queryKey: ['summary', { year, month, currency }],
    queryFn: () => loadSummary(year, month, currency, t('pages.overview.loadSummaryFailed')),
    // The last month stays until the next one is here, so the page moves from one to the other.
    // Not across currencies: the old amounts would carry the new symbol.
    placeholderData: (previous, previousQuery) =>
      (previousQuery?.queryKey[1] as { currency?: string } | undefined)?.currency === currency ? previous : undefined,
  });
  const target = useMemo<Stage | undefined>(
    () => loaded && { data: loaded, reach: loaded.daily_cumulative_expense.length - 1 },
    [loaded],
  );
  const stage = useTween(target, mixStage) ?? target;
  const data = loaded && stage?.data;
  const isPhone = useIsMobile();

  // Latest transactions of the selected month (up to today for the current one).
  const latestEnd = isCurrentMonth ? now : new Date(year, month, 0);
  const latestStart = new Date(year, month - 1, 1);
  const latestInRange = latestEnd >= latestStart;
  const { data: latest = [] } = useQuery({
    queryKey: ['transactions', 'overview-latest', { start: isoDate(latestStart), end: isoDate(latestEnd) }],
    queryFn: async () => {
      const response = await transactionsApi.getAll({
        start_date: isoDate(latestStart),
        end_date: isoDate(latestEnd),
        limit: LATEST_COUNT,
      });
      return (response.data ?? []).slice(0, LATEST_COUNT);
    },
    enabled: latestInRange,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await categoriesApi.getAll()).data || [],
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: async () => (await accountsApi.getAll()).data || [],
  });

  // Warm the monthly analytics page the chart links to.
  useEffect(() => {
    queryClient.prefetchQuery({
      queryKey: ['monthly-analytics', { year, month, currency }],
      queryFn: async () => {
        const response = await analyticsApi.getMonthly({ year, month, base_currency: currency });
        if (response.success && response.data) return response.data;
        throw new Error(response.message || t('pages.overview.loadMonthlyFailed'));
      },
    });
  }, [month, year, currency, queryClient, t]);

  const money = (value: number) => formatMoneyWhole(value, currency);
  const percentOf = (value: number, whole: number) =>
    formatNumber(whole > 0 ? value / whole : 0, { style: 'percent', maximumFractionDigits: 0 });

  const view = useMemo(() => {
    if (!data) return null;

    const income = whole(data.total_income);
    const expense = whole(data.total_expense);
    const saving = whole(data.total_saving);
    const investing = whole(data.total_investment);
    // As the API defines them: profit = income - expenses - investing,
    // net cash flow = profit - saving.
    const profit = whole(data.profit);
    const left = whole(data.net_cash_flow);

    const average = data.six_month_average;
    // The average leaves one-offs out, so the figure compared with it does too.
    const usual = data.without_one_offs;
    const parts = (value: number) => formatMoneyParts(value, currency, 0);
    const usualIncome = usual?.income ?? income;
    const ofIncome = (value: number) =>
      usualIncome > 0 ? t('metrics.ofIncome', { rate: percentOf(value, usualIncome) }) : undefined;

    const cashFlow: Metric = {
      key: 'cashFlow',
      label: t('metrics.cashFlow'),
      value: left,
      parts: parts(left),
      comparison: { average: average?.net_cash_flow, value: usual?.net_cash_flow, direction: 'higherIsBetter', unit: 'amount' },
    };
    const figures: Metric[] = [
      {
        key: 'profit',
        label: t('metrics.profit'),
        value: profit,
        parts: parts(profit),
        comparison: { average: average?.profit, value: usual?.profit, direction: 'higherIsBetter', unit: 'amount' },
      },
      {
        key: 'income',
        label: t('metrics.income'),
        value: income,
        parts: parts(income),
        comparison: { average: average?.income, value: usual?.income, direction: 'higherIsBetter', unit: 'percent' },
      },
      {
        key: 'expenses',
        label: t('metrics.expenses'),
        value: expense,
        parts: parts(expense),
        comparison: { average: average?.expense, value: usual?.expense, direction: 'lowerIsBetter', unit: 'percent' },
      },
      {
        key: 'saved',
        label: t('metrics.saved'),
        value: saving,
        parts: parts(saving),
        sub: ofIncome(usual?.saving ?? saving),
        comparison: { average: average?.saving, value: usual?.saving, direction: 'higherIsBetter', unit: 'percent' },
      },
      {
        key: 'invested',
        label: t('metrics.invested'),
        value: investing,
        parts: parts(investing),
        sub: ofIncome(usual?.investment ?? investing),
        comparison: { average: average?.investment, value: usual?.investment, direction: 'higherIsBetter', unit: 'percent' },
      },
    ];

    // The bar splits the money the month had to work with. That is income, unless more was taken
    // out of savings than put in: then net saving is negative (and drawn as nothing) and the net
    // withdrawal is extra money to spend, so it joins the whole. Spent + saved + invested + cash
    // flow then always add up to 100 %.
    const fromSavings = saving < 0 ? -saving : 0;
    const available = income + fromSavings;
    const splitSegments: SplitSegment[] =
      available > 0
        ? [
            { key: 'spent', label: t('pages.overview.spent'), value: expense, percent: percentOf(expense, available), tone: 'strong' },
            { key: 'saved', label: t('pages.overview.saved'), value: saving, percent: percentOf(saving, available), tone: 'soft' },
            { key: 'invested', label: t('pages.overview.invested'), value: investing, percent: percentOf(investing, available), tone: 'medium' },
            { key: 'left', label: t('pages.overview.left'), value: left, percent: percentOf(left, available), tone: 'accent' },
          ]
        : [];

    const sorted = data.expense_categories;
    const top = sorted.slice(0, MAX_CATEGORY_ROWS);
    const rest = sorted.slice(MAX_CATEGORY_ROWS);
    // Each row links to the month's transactions in its category; "Other" to all the categories
    // it groups (the category filter takes several ids).
    const ids = (categories: typeof sorted) =>
      categories.every((category) => category.category_id !== null)
        ? categories.map((category) => String(category.category_id)).join(',')
        : null;
    const rows = top.map((category) => ({ key: category.name, label: category.name, value: category.total, categoryIds: ids([category]) }));
    if (rest.length > 0) {
      rows.push({ key: '__other', label: t('pages.overview.other'), value: rest.reduce((sum, category) => sum + category.total, 0), categoryIds: ids(rest) });
    }
    const largest = Math.max(...rows.map((row) => row.value), 0);
    const monthKey = `${year}-${pad(month)}`;
    const categoryRows: LineRow[] = rows.map((row) => {
      const amount = formatMoneyWhole(row.value, currency);
      return {
        key: row.key,
        label: row.label,
        amount,
        ratio: largest > 0 ? row.value / largest : 0,
        ...(row.categoryIds && {
          href: transactionsUrl({ year: String(year), month: monthKey, category: row.categoryIds }),
          linkLabel: t('pages.overview.viewCategoryTransactions', { category: row.label }),
          onNavigate: forgetTransactionFilters,
        }),
      };
    });

    const isEmpty =
      isZero(income) && isZero(expense) && isZero(saving) && isZero(investing) && sorted.length === 0;

    return { cashFlow, figures, splitSegments, fromSavings, categoryRows, isEmpty };
    // percentOf only depends on formatNumber.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currency, data, formatNumber, t, month, year]);

  const compactNumber = (value: number) => formatNumber(value, { notation: 'compact', maximumFractionDigits: 1 });

  const header = (
    <div className="mb-7 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 lg:mb-10">
      <h1 className="sr-only">{t('pages.overview.title')}</h1>
      <PeriodNavigator mode="month" month={month} year={year} years={years} onChange={setPeriod} size="lg" className="max-lg:w-full" />
      <button
        type="button"
        onClick={openAddTransaction}
        aria-label={t('pages.overview.addTransactionShortcut')}
        className="hidden h-11 items-center gap-2.5 whitespace-nowrap rounded-full bg-primary px-[1.125rem] text-[0.90625rem] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:inline-flex"
      >
        <Plus className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
        {t('pages.overview.addTransaction')}
        <kbd className="rounded-[0.3125rem] border border-primary-foreground/35 px-[0.3125rem] py-px font-sans text-[0.6875rem] font-medium" aria-hidden="true">N</kbd>
      </button>
    </div>
  );

  if (isLoading || (isPlaceholderData && view?.isEmpty)) {
    return (
      <div>
        {header}
        <OverviewSkeleton />
      </div>
    );
  }

  if (error || !loaded || !data || !view) {
    return (
      <div>
        {header}
        <QueryErrorState title={t('pages.overview.errorTitle')} error={error} fallback={t('states.noDataAvailable')} onRetry={() => refetch()} retrying={isFetching} />
      </div>
    );
  }

  if (view.isEmpty) {
    return (
      <div>
        {header}
        <div className="flex min-h-[20rem] flex-col items-center justify-center gap-2 text-center">
          <p className="text-[1.1875rem] font-light">{t('pages.overview.emptyTitle', { month: monthYear })}</p>
          <p className="max-w-[40ch] text-sm text-muted-foreground">{t('pages.overview.emptyDescription')}</p>
          {!isCurrentMonth && (
            <Button
              variant="ghost"
              className="mt-2"
              onClick={() => setPeriod(now.getMonth() + 1, now.getFullYear())}
            >
              {t('common.thisMonth')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const daily = data.daily_cumulative_expense;
  const averageSeries = data.average_daily_cumulative_expense;
  const averageHasData = averageSeries.some((value) => value > 0);
  const hasSpending = daily.some((value) => value > 0) || averageHasData;
  const comparisonSeries = averageHasData ? averageSeries : [];

  // The label describes the month itself, not a frame of the way there.
  const lastDay = loaded.daily_cumulative_expense.length;
  const chartAria = [
    t('pages.overview.chartAria', { month: monthLong }),
    // Amounts stay out of the accessible name while amounts are hidden.
    !isPrivacyMode && lastDay > 0
      ? averageHasData
        ? t('pages.overview.chartAriaDetailAverage', {
            amount: money(loaded.daily_cumulative_expense[lastDay - 1]),
            day: lastDay,
            average: money(loaded.average_daily_cumulative_expense[lastDay - 1] ?? 0),
          })
        : t('pages.overview.chartAriaDetail', { amount: money(loaded.daily_cumulative_expense[lastDay - 1]), day: lastDay })
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const split =
    view.splitSegments.length > 0 ? (
      <>
        <SplitBar segments={view.splitSegments} legend="grid" />
        {view.fromSavings > 0 && (
          <p className="mt-2 text-[0.8125rem] text-muted-foreground">
            <SensitiveValue>{t('pages.overview.includesFromSavings', { amount: money(view.fromSavings) })}</SensitiveValue>
          </p>
        )}
      </>
    ) : (
      <p className="text-[0.8125rem] text-muted-foreground">{t('pages.overview.noIncome')}</p>
    );

  const accountCurrency = (accountId: string) => accounts.find((account) => account.accounts_id_pk === accountId)?.currency || currency;
  const categoryName = (categoryId: number) =>
    categories.find((category) => category.categories_id_pk === categoryId)?.category_name ?? '';

  return (
    <div>
      {header}

      {/* Dimmed while the month in the title is still loading and the last one is on screen. */}
      <div aria-busy={isPlaceholderData} className={cn('transition-opacity duration-200', isPlaceholderData && 'pointer-events-none opacity-60')}>
        <section className="gap-x-[4.5rem] lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
          <div className="flex min-w-0 flex-col">
            <h2 className="text-base font-normal text-muted-foreground">{view.cashFlow.label}</h2>
            <p
              className={cn(
                'mt-1 whitespace-nowrap text-[clamp(3rem,17vw,4.375rem)] font-light leading-[1.05] tracking-[-0.045em] tabular-nums lg:text-[clamp(3.75rem,6vw,5.5rem)]',
                view.cashFlow.value < 0 && 'text-destructive',
              )}
            >
              <SensitiveValue>
                <FigureParts parts={view.cashFlow.parts} currencyScale="0.42em" />
              </SensitiveValue>
            </p>
            <ComparisonLine
              value={view.cashFlow.comparison?.value ?? view.cashFlow.value}
              comparison={view.cashFlow.comparison}
              formatAmount={money}
              className="mt-2 text-base"
            />
            {/* On a phone the split comes after the chart, below. */}
            <div className="mt-auto hidden pt-8 lg:block">{split}</div>
          </div>

          <div className="mt-8 min-w-0 lg:mt-0">
            <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-1">
              <h2 className="text-base font-normal text-muted-foreground">{t('pages.overview.spendingThroughMonth')}</h2>
              {averageHasData && <ChartLegend items={[{ label: t('pages.overview.sixMonthAverage'), dashed: true }]} />}
              <Link to={`/dashboard/analytics/monthly?month=${pad(month)}&year=${year}`} className={cn(quietLink, 'sm:ml-auto')}>
                {t('pages.overview.monthlyAnalytics')}
              </Link>
            </div>
            {hasSpending ? (
              <SeriesLineChart
                length={daysInMonth}
                primary={daily}
                reach={stage?.reach}
                area
                height={isPhone ? 244 : 330}
                comparison={comparisonSeries}
                formatAxis={compactNumber}
                formatValue={money}
                xLabel={(index) => String(index + 1)}
                tooltipTitle={(index) => t('pages.overview.chartDay', { day: index + 1 })}
                primaryName={monthLong}
                comparisonName={t('pages.overview.sixMonthAverage')}
                ariaLabel={chartAria}
              />
            ) : (
              <p className="py-12 text-sm text-muted-foreground">{t('pages.overview.noSpendingYet')}</p>
            )}
          </div>
          <div className="mt-8 lg:hidden">{split}</div>
        </section>

        <MetricGrid
          metrics={view.figures}
          rowsOnPhone
          className="mt-10 sm:grid-cols-3 lg:mt-14 lg:grid-cols-5"
          formatAmount={money}
        />

        <section className="mt-12 gap-x-16 lg:mt-[3.75rem] lg:grid lg:grid-cols-2">
          <div className="min-w-0">
            <h2 className={cn(sectionTitle, 'mb-1.5')}>{t('pages.overview.whereItWent')}</h2>
            {view.categoryRows.length > 0 ? (
              <LineRows rows={view.categoryRows} />
            ) : (
              <p className="py-3 text-sm text-muted-foreground">{t('pages.overview.noExpenses')}</p>
            )}
          </div>

          <div className="mt-10 min-w-0 lg:mt-0">
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
              <h2 className={sectionTitle}>{t('pages.overview.latest')}</h2>
              <Link to="/dashboard/transactions" className={quietLink}>
                {t('pages.overview.viewAll')}
              </Link>
            </div>
          {latest.length > 0 ? (
            <RowList>
              {latest.map((transaction, index) => {
                const category = categoryName(transaction.category_id_fk);
                const date = formatDate(transaction.date, { day: 'numeric', month: 'short' });
                const amount = Number(transaction.amount);
                const title = transactionTitle(transaction);
                return (
                  <RowListItem
                    key={transaction.id_pk}
                    onSelect={() => openTransaction(transaction)}
                    className={index >= LATEST_COUNT_COMPACT ? 'max-lg:hidden' : undefined}
                    primary={title || category || date}
                    secondary={
                      title ? (
                        <>
                          {category && <span className="min-w-0 truncate">{category}</span>}
                          <span className="shrink-0 whitespace-pre">{category ? ' · ' : ''}{date}</span>
                        </>
                      ) : category ? (
                        date
                      ) : undefined
                    }
                    amount={`${amount > 0 ? '+' : ''}${formatMoney(amount, accountCurrency(transaction.account_id_fk))}`}
                    tone={amount > 0 ? 'positive' : amount < 0 ? 'negative' : 'muted'}
                  />
                );
              })}
            </RowList>
          ) : (
            <p className="py-3 text-sm text-muted-foreground">{t('pages.overview.noTransactions')}</p>
          )}
          </div>
        </section>
      </div>
    </div>
  );
}
