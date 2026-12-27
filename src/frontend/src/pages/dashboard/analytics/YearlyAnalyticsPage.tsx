import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { useUrlState } from '@/hooks/use-url-state';
import { useAvailableYears } from '@/hooks/use-available-years';
import { PeriodNavigator } from '@/components/period/PeriodNavigator';
import { Button } from '@/components/ui/button';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { AnalyticsSkeleton } from '@/components/skeletons';
import { useUser } from '@/contexts/user-context';
import { analyticsApi } from '@/lib/api/endpoints';
import type { YearlyChange } from '@/lib/api/types';
import { DeferredRender } from '@/components/performance/DeferredRender';
import { YearlyHeatmap } from '@/components/analytics/YearlyHeatmap';
import { StatementDocument, type StatementTable } from '@/components/analytics/StatementDocument';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { MetricGrid, type Metric } from '@/components/data/MetricGrid';
import { TextTabs } from '@/components/data/TextTabs';
import { formatMoneyParts, formatMoneyWhole } from '@/lib/currency';
import { pluralKey } from '@/lib/i18n/plural';
import { cn } from '@/lib/utils';
import { forgetTransactionFilters, localDate, transactionsUrl } from '@/pages/dashboard/transactions/helpers';
import { Section } from './yearly/Section';
import { SpendingChanges } from './yearly/SpendingChanges';
import { TagsAndMerchants } from './yearly/TagsAndMerchants';
import { YearBalance } from './yearly/YearBalance';
import { YearlyWorth } from './yearly/YearlyWorth';
import { YearMonths, type YearRecord } from './yearly/YearMonths';

/** The API names months by English abbreviation; this maps them to a 0-based index. */
const MONTH_INDEX: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/** A value that displays as 0 is 0: no "-0". */
const whole = (value: number) => (Math.abs(value) < 0.5 ? 0 : value);

export default function YearlyAnalyticsPage() {
  const { formatCurrency, formatMonth, formatNumber, t, locale, currency } = useUser();
  const [selectedYear, setSelectedYear] = useUrlState('year', new Date().getFullYear().toString());
  const selectedYearNumber = parseInt(selectedYear);
  const [oneOffs, setOneOffs] = useUrlState<'without' | 'all'>('oneoffs', 'without');
  const includeOneOffs = oneOffs === 'all';
  const years = useAvailableYears({ include: selectedYearNumber });

  const monthHref = (monthAbbr: string) => {
    const index = MONTH_INDEX[monthAbbr];
    return index === undefined
      ? null
      : `/dashboard/analytics/monthly?year=${selectedYear}&month=${String(index + 1).padStart(2, '0')}`;
  };
  const monthShort = (monthAbbr: string) =>
    MONTH_INDEX[monthAbbr] === undefined ? monthAbbr : formatMonth(MONTH_INDEX[monthAbbr], 'short');
  const monthLong = (monthAbbr: string) =>
    MONTH_INDEX[monthAbbr] === undefined ? monthAbbr : formatMonth(MONTH_INDEX[monthAbbr], 'long');

  const yearlyQuery = (include: boolean) => ({
    queryKey: ['yearly-analytics', selectedYearNumber, currency, include],
    queryFn: async () => {
      const response = await analyticsApi.getYearly({ year: selectedYearNumber, base_currency: currency, include_one_offs: include });
      if (response.success && response.data) {
        return response.data;
      }
      throw new Error(response.message || t('pages.yearlyAnalytics.loadFailed'));
    },
    placeholderData: keepPreviousData,
  });
  const { data, isLoading, error, refetch, isFetching } = useQuery(yearlyQuery(includeOneOffs));
  // The printed statement is a record of the year, so it always has everything in it.
  const everything = useQuery({ ...yearlyQuery(true), placeholderData: undefined, enabled: !!data && data.one_off_count > 0 });
  const statementData = data?.one_off_count ? everything.data : data;

  const { data: worth } = useQuery({
    queryKey: ['yearly-worth', selectedYearNumber, currency],
    queryFn: async () => (await analyticsApi.getYearlyWorth({ year: selectedYearNumber, base_currency: currency })).data,
    placeholderData: keepPreviousData,
  });

  const { data: heatmapData } = useQuery({
    queryKey: ['yearly-heatmap', selectedYearNumber, currency],
    queryFn: async () => {
      const response = await analyticsApi.getYearlyHeatmap({ year: selectedYearNumber, base_currency: currency });
      if (response.success) return response.data;
      return [];
    },
    placeholderData: keepPreviousData,
  });

  const monthRows = useMemo(() => data?.months.map((month, index) => {
    const income = data.monthly_income[index] || 0;
    const expenses = data.monthly_expense[index] || 0;
    const savings = data.monthly_saving[index] || 0;
    const investments = data.monthly_investment[index] || 0;

    // Mirrors the backend's yearly totals: profit is income net of expenses and
    // investments; cash flow additionally nets out what went into savings. The monthly
    // arrays already use income-without-savings-withdrawals and net savings, so summing
    // these columns reconciles with the figures at the top of the page.
    const profit = income - expenses - investments;

    return {
      month,
      income,
      expenses,
      savings,
      investments,
      profit,
      cashflow: profit - savings,
      savingsRate: income > 0 ? (savings / income) * 100 : 0,
      investmentRate: income > 0 ? (investments / income) * 100 : 0,
    };
  }) ?? [], [data]);

  const header = (canExport: boolean) => (
    <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <h1 className="min-w-0 text-[1.5rem] font-medium tracking-tight text-foreground sm:text-[1.625rem]">
        {selectedYear}
        <span className="ml-3 whitespace-nowrap text-[1rem] font-normal text-muted-foreground">
          {t('pages.yearlyAnalytics.title')}
        </span>
      </h1>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PeriodNavigator
          mode="year"
          year={selectedYearNumber}
          years={years}
          onChange={(_, y) => setSelectedYear(String(y))}
          className="[&>div:first-child]:gap-1 [&>div:first-child]:border-transparent [&>div:first-child]:bg-transparent [&>div:first-child]:p-0 [&>div:first-child]:shadow-none"
        />
        <Button variant="outline" className="h-11 px-4" onClick={() => window.print()} disabled={!canExport || !statementData}>
          <FileDown className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
          {t('pages.yearlyAnalytics.exportPdf')}
        </Button>
      </div>
    </div>
  );

  if (isLoading) {
    return (
      <div className="screen-content">
        {header(false)}
        <AnalyticsSkeleton />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="screen-content">
        {header(false)}
        <QueryErrorState title={t('pages.yearlyAnalytics.errorTitle')} error={error} fallback={t('states.noDataAvailable')} onRetry={() => refetch()} retrying={isFetching} />
      </div>
    );
  }

  // ---- Print statement ---------------------------------------------------------------------------
  const buildTable = (title: string, rec: Record<string, number>): StatementTable => {
    const entries = Object.entries(rec).filter(([, v]) => v !== 0).sort(([, a], [, b]) => b - a);
    return {
      title,
      rows: entries.map(([label, v]) => ({ label, value: formatCurrency(v) })),
      total: { label: t('statement.total'), value: formatCurrency(entries.reduce((s, [, v]) => s + v, 0)) },
    };
  };

  const statement = statementData && (
    <div className="print-statement">
      <StatementDocument
        brand={t('appName')}
        title={t('statement.yearlyTitle')}
        period={selectedYear}
        summary={[
          { label: t('metrics.income'), value: formatCurrency(statementData.total_income), tone: 'income' },
          { label: t('metrics.expenses'), value: formatCurrency(statementData.total_expense), tone: 'expense' },
          { label: t('metrics.savings'), value: formatCurrency(statementData.total_saving) },
          { label: t('metrics.investments'), value: formatCurrency(statementData.total_investment) },
          { label: t('metrics.profit'), value: formatCurrency(statementData.profit), emphasis: true, tone: statementData.profit >= 0 ? 'income' : 'expense' },
          { label: t('metrics.cashFlow'), value: formatCurrency(statementData.net_cash_flow) },
        ]}
        tables={[
          buildTable(t('statement.incomeByCategory'), statementData.income_by_category),
          buildTable(t('statement.expensesByCategory'), statementData.expense_by_category),
          buildTable(t('statement.savingsByCategory'), statementData.saving_by_category),
          buildTable(t('statement.investmentsByCategory'), statementData.investment_by_category),
        ]}
      />
    </div>
  );

  const isEmpty =
    whole(data.total_income) === 0 &&
    whole(data.total_expense) === 0 &&
    whole(data.total_saving) === 0 &&
    whole(data.total_investment) === 0 &&
    data.one_off_count === 0;

  if (isEmpty) {
    return (
      <>
        <div className="screen-content">
          {header(true)}
          <div className="flex min-h-[20rem] flex-col items-center justify-center gap-2 text-center">
            <p className="text-[1.1875rem] font-light">{t('pages.yearlyAnalytics.emptyTitle', { year: selectedYear })}</p>
            <p className="max-w-[40ch] text-sm text-muted-foreground">{t('pages.yearlyAnalytics.emptyDescription')}</p>
          </div>
        </div>
        {statement}
      </>
    );
  }

  // ---- Summary figures ---------------------------------------------------------------------------
  const money = (value: number) => formatMoneyWhole(value, currency);
  const parts = (value: number) => formatMoneyParts(value, currency, 0);
  const percent = (value: number) => formatNumber(value / 100, { style: 'percent', maximumFractionDigits: 1 });

  /** "+6 % vs. 2025", green when that is good news. An amount where a percentage would say nothing. */
  const comparison = data.comparison;
  const against = (change: YearlyChange | undefined, better: 'higher' | 'lower', unit: 'percent' | 'amount'): ReactNode => {
    if (!change || !comparison) return null;
    const share = unit === 'percent' && change.change_pct !== null ? Math.round(change.change_pct) : null;
    const difference = share ?? whole(change.change);
    const text = difference === 0
      ? t('pages.yearlyAnalytics.sameAs', { year: comparison.year })
      : t('pages.yearlyAnalytics.versus', {
          change: share !== null
            ? formatNumber(share / 100, { style: 'percent', signDisplay: 'exceptZero' })
            : `${difference > 0 ? '+' : '−'}${money(Math.abs(difference))}`,
          year: comparison.year,
        });
    const tone = difference === 0
      ? 'text-muted-foreground'
      : (difference > 0) === (better === 'higher') ? 'text-success' : 'text-destructive';
    return <span className={tone}><SensitiveValue>{text}</SensitiveValue></span>;
  };

  const income = whole(data.total_income);
  const ofIncome = (rate: number) => (income > 0 ? t('metrics.ofIncome', { rate: percent(rate) }) : undefined);

  const metrics: Metric[] = [
    {
      key: 'income',
      label: t('metrics.income'),
      value: income,
      parts: parts(income),
      note: against(comparison?.income, 'higher', 'percent'),
    },
    {
      key: 'expenses',
      label: t('metrics.expenses'),
      value: whole(data.total_expense),
      parts: parts(whole(data.total_expense)),
      note: against(comparison?.expense, 'lower', 'percent'),
    },
    {
      key: 'saved',
      label: t('metrics.saved'),
      value: whole(data.total_saving),
      parts: parts(whole(data.total_saving)),
      sub: ofIncome(data.savings_rate),
      note: against(comparison?.saving, 'higher', 'percent'),
    },
    {
      key: 'invested',
      label: t('metrics.invested'),
      value: whole(data.total_investment),
      parts: parts(whole(data.total_investment)),
      sub: ofIncome(data.investment_rate),
      note: against(comparison?.investment, 'higher', 'percent'),
    },
    {
      key: 'profit',
      label: t('metrics.profit'),
      value: whole(data.profit),
      parts: parts(whole(data.profit)),
      note: against(comparison?.profit, 'higher', 'amount'),
    },
    {
      key: 'cashflow',
      label: t('metrics.cashFlow'),
      value: whole(data.net_cash_flow),
      parts: parts(whole(data.net_cash_flow)),
      accent: true,
      note: against(comparison?.net_cash_flow, 'higher', 'amount'),
    },
  ];

  // ---- Records: the year's standout months, each linking to that month --------------------------
  const { highest_expense_month: mostSpent, most_saved_month: mostSaved, highest_savings_rate_month: topRate } = data.highlights;
  const records: YearRecord[] = [
    { key: 'spend', label: t('pages.yearlyAnalytics.highestSpend'), month: mostSpent.month, value: money(mostSpent.value) },
    { key: 'saved', label: t('pages.yearlyAnalytics.mostSaved'), month: mostSaved.month, value: money(mostSaved.value) },
    { key: 'rate', label: t('pages.yearlyAnalytics.topSavingsRate'), month: topRate.month, value: percent(topRate.value) },
  ];

  const oneOffText = t(
    pluralKey(locale, data.one_off_count, includeOneOffs ? 'pages.yearlyAnalytics.included' : 'pages.yearlyAnalytics.leftOut'),
    { count: data.one_off_count },
  );
  const wholeYearCompared = comparison?.until.endsWith('-12-31');

  return (
    <>
      <div className="screen-content">
        {header(true)}

        {(data.one_off_count > 0 || comparison) && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6">
            {data.one_off_count > 0 && (
              <div className="flex flex-wrap items-center gap-x-7">
                <TextTabs
                  label={t('pages.yearlyAnalytics.oneOffs')}
                  value={oneOffs}
                  onChange={setOneOffs}
                  options={[
                    { value: 'without', label: t('pages.yearlyAnalytics.withoutOneOffs') },
                    { value: 'all', label: t('pages.yearlyAnalytics.everything') },
                  ]}
                />
                <Link
                  to={transactionsUrl({ year: selectedYear, oneoff: 'yes' })}
                  onClick={forgetTransactionFilters}
                  className="inline-flex min-h-8 items-center rounded-sm text-[0.8125rem] text-muted-foreground underline decoration-foreground/30 underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {oneOffText}
                </Link>
              </div>
            )}
            {comparison && (
              <p className="text-[0.8125rem] text-muted-foreground">
                {t('pages.yearlyAnalytics.comparedWith', {
                  period: wholeYearCompared
                    ? comparison.year
                    : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' })
                        .formatRange(new Date(comparison.year, 0, 1), localDate(comparison.until)),
                })}
              </p>
            )}
          </div>
        )}

        <section aria-label={t('pages.yearlyAnalytics.title')} className={cn('transition-opacity', data.one_off_count === 0 && !comparison && 'mt-8', isFetching && 'opacity-60')}>
          <MetricGrid metrics={metrics} className="grid-cols-2 sm:grid-cols-3 xl:grid-cols-6" formatAmount={money} />
        </section>

        <div className="mt-14 space-y-16">
          <SpendingChanges
            year={selectedYearNumber}
            previousYear={comparison?.year ?? null}
            categories={data.categories}
            currency={currency}
          />

          {worth && worth.dates.length > 1 && <YearlyWorth worth={worth} />}

          {(data.tags.length > 0 || data.top_merchants.length > 0) && (
            <TagsAndMerchants year={selectedYearNumber} tags={data.tags} merchants={data.top_merchants} currency={currency} />
          )}

          <DeferredRender fallback={<div className="min-h-[60rem]" />}>
            <YearMonths rows={monthRows} records={records} monthHref={monthHref} monthShort={monthShort} monthLong={monthLong} />
          </DeferredRender>

          <DeferredRender fallback={<div className="min-h-[18rem]" />}>
            <YearBalance data={data} monthShort={monthShort} monthLong={monthLong} />
          </DeferredRender>

          <DeferredRender fallback={<div className="min-h-[14rem]" />}>
            <Section id="yearly-days" title={t('pages.yearlyAnalytics.days')}>
              {heatmapData && heatmapData.length > 0 ? (
                <YearlyHeatmap key={selectedYearNumber} data={heatmapData} year={selectedYearNumber} />
              ) : (
                <p className="py-6 text-sm text-muted-foreground">{t('pages.yearlyAnalytics.heatmapNoData')}</p>
              )}
            </Section>
          </DeferredRender>
        </div>
      </div>

      {statement}
    </>
  );
}
