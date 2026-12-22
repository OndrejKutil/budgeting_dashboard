import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { MonthlyAnalyticsSkeleton, SpendingSkeleton } from '@/components/skeletons';
import { PeriodNavigator } from '@/components/period/PeriodNavigator';
import { MetricGrid, type Metric } from '@/components/data/MetricGrid';
import { StatementDocument, type StatementTable } from '@/components/analytics/StatementDocument';
import { CategorySpending } from '@/components/analytics/CategorySpending';
import { SpendingChart } from '@/components/analytics/SpendingChart';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import { useAvailableYears } from '@/hooks/use-available-years';
import { useUrlPeriod } from '@/hooks/use-url-state';
import { analyticsApi } from '@/lib/api/endpoints';
import type { CategoryBreakdownData, MonthlyAnalytics } from '@/lib/api/types/base';
import { formatMoneyBare, formatMoneyParts, formatMoneyWhole } from '@/lib/currency';
import { toLocalDateString } from '@/lib/dates';

/** With fewer full months behind them nobody gets a forecast (MIN_FULL_MONTHS in the backend). */
const FORECAST_MIN_MONTHS = 4;

/** A value that displays as 0 is 0: no "-0". */
const whole = (value: number) => (Math.abs(value) < 0.5 ? 0 : value);

export default function MonthlyAnalyticsPage() {
  const { formatDate, formatMonth, formatNumber, formatCurrency, t, currency } = useUser();
  const { isPrivacyMode } = usePrivacyMode();
  const { month, year, setPeriod } = useUrlPeriod();
  const years = useAvailableYears({ include: year });

  const now = useMemo(() => new Date(), []);
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;
  const monthLong = formatMonth(month - 1, 'long');
  const daysInMonth = new Date(year, month, 0).getDate();

  const { data, isLoading, error, refetch, isFetching } = useQuery<MonthlyAnalytics>({
    queryKey: ['monthly-analytics', { year, month, currency }],
    queryFn: async () => {
      const result = await analyticsApi.getMonthly({ year, month, base_currency: currency });
      if (result.success && result.data) {
        return result.data;
      }
      throw new Error(result.message || t('pages.monthlyAnalytics.loadFailed'));
    },
    placeholderData: keepPreviousData,
  });

  // Loaded beside the page's own data and never waited for: without it the page simply has no
  // forecast. The day is in the key because the forecast is made for today.
  const { data: forecastData, isLoading: isForecastLoading } = useQuery({
    queryKey: ['spending-forecast', { date: toLocalDateString(now), currency }],
    queryFn: async () => (await analyticsApi.getSpendingForecast({ year, month, base_currency: currency })).data,
    enabled: isCurrentMonth,
    retry: 1,
  });
  const forecast = isCurrentMonth ? forecastData?.forecast : null;

  const money = (value: number) => formatMoneyWhole(value, currency);

  const header = (canExport: boolean) => (
    <div className="no-print mb-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 lg:mb-10">
      <h1 className="min-w-0 text-[1.5rem] font-medium tracking-tight text-foreground sm:text-[1.625rem]">
        {formatDate(new Date(year, month - 1, 1), { month: 'long', year: 'numeric' })}
      </h1>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PeriodNavigator
          mode="month"
          month={month}
          year={year}
          years={years}
          onChange={setPeriod}
          className="[&>div:first-child]:gap-1 [&>div:first-child]:border-transparent [&>div:first-child]:bg-transparent [&>div:first-child]:p-0 [&>div:first-child]:shadow-none"
        />
        <Button variant="outline" className="h-11 px-4" onClick={() => window.print()} disabled={!canExport}>
          <FileDown className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
          {t('pages.monthlyAnalytics.exportPdf')}
        </Button>
      </div>
    </div>
  );

  if (isLoading) {
    return (
      <div className="screen-content">
        {header(false)}
        <MonthlyAnalyticsSkeleton label={t('pages.monthlyAnalytics.loading')} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="screen-content">
        {header(false)}
        <QueryErrorState title={t('pages.monthlyAnalytics.errorTitle')} error={error} fallback={t('states.noDataAvailable')} onRetry={() => refetch()} retrying={isFetching} />
      </div>
    );
  }

  const buildTable = (title: string, rows: CategoryBreakdownData[]): StatementTable => {
    const sorted = rows.slice().sort((a, b) => b.total - a.total);
    return {
      title,
      rows: sorted.map((r) => ({ label: r.category, value: formatCurrency(r.total) })),
      total: { label: t('statement.total'), value: formatCurrency(rows.reduce((s, r) => s + r.total, 0)) },
    };
  };

  const statementTables: StatementTable[] = [
    buildTable(t('statement.incomeByCategory'), data.income_breakdown),
    buildTable(t('statement.expensesByCategory'), data.expenses_breakdown),
    buildTable(t('statement.savingsByCategory'), data.saving_breakdown),
    buildTable(t('statement.investmentsByCategory'), data.investment_breakdown),
  ];

  const statement = (
    <div className="print-statement">
      <StatementDocument
        brand={t('appName')}
        title={t('statement.monthlyTitle')}
        period={`${monthLong} ${year}`}
        summary={[
          { label: t('metrics.income'), value: formatCurrency(data.income), tone: 'income' },
          { label: t('metrics.expenses'), value: formatCurrency(data.expenses), tone: 'expense' },
          { label: t('metrics.savings'), value: formatCurrency(data.savings) },
          { label: t('metrics.investments'), value: formatCurrency(data.investments) },
          { label: t('metrics.profit'), value: formatCurrency(data.profit), emphasis: true, tone: data.profit >= 0 ? 'income' : 'expense' },
          { label: t('metrics.cashFlow'), value: formatCurrency(data.cashflow) },
        ]}
        tables={statementTables}
      />
    </div>
  );

  const isEmpty =
    whole(data.income) === 0 &&
    whole(data.expenses) === 0 &&
    whole(data.savings) === 0 &&
    whole(data.investments) === 0 &&
    data.income_breakdown.length === 0 &&
    data.expenses_breakdown.length === 0 &&
    data.saving_breakdown.length === 0 &&
    data.investment_breakdown.length === 0;

  if (isEmpty) {
    return (
      <>
        <div className="screen-content">
          {header(true)}
          <div className="flex min-h-[20rem] flex-col items-center justify-center gap-2 text-center">
            <p className="text-[1.1875rem] font-light">
              {t('pages.monthlyAnalytics.emptyTitle', { month: `${monthLong} ${year}` })}
            </p>
            <p className="max-w-[40ch] text-sm text-muted-foreground">{t('pages.monthlyAnalytics.emptyDescription')}</p>
            {!isCurrentMonth && (
              <Button variant="ghost" className="mt-2" onClick={() => setPeriod(now.getMonth() + 1, now.getFullYear())}>
                {t('common.thisMonth')}
              </Button>
            )}
          </div>
        </div>
        {statement}
      </>
    );
  }

  const figures = [
    { key: 'income', label: t('metrics.income'), amount: data.income },
    { key: 'expenses', label: t('metrics.expenses'), amount: data.expenses },
    { key: 'saved', label: t('metrics.saved'), amount: data.savings },
    { key: 'invested', label: t('metrics.invested'), amount: data.investments },
    { key: 'profit', label: t('metrics.profit'), amount: data.profit },
    { key: 'cashflow', label: t('metrics.cashFlow'), amount: data.cashflow },
  ];
  const metrics: Metric[] = figures.map(({ key, label, amount }) => {
    const value = whole(amount);
    return { key, label, value, parts: formatMoneyParts(value, currency, 0) };
  });

  // ---- Spending so far, as a running total -------------------------------------------------------
  const elapsedDays = Math.max(0, Math.min(data.run_rate.days_elapsed, daysInMonth));
  const daily = Array.from({ length: elapsedDays }, () => 0);
  for (const item of data.daily_spending_heatmap) {
    const day = Number(item.day.slice(8, 10));
    if (day >= 1 && day <= elapsedDays) daily[day - 1] += Number(item.amount);
  }
  let sum = 0;
  const spent = forecast?.daily_spent ?? daily.map((value) => (sum += value));
  const spentTotal = spent[spent.length - 1] ?? 0;
  const dayLabel = (day: number) => formatDate(new Date(year, month - 1, day), { month: 'short', day: 'numeric' });
  const endOfMonth = formatDate(new Date(year, month, 0), { month: 'long', day: 'numeric' });
  const chartLabel = () => {
    if (!forecast) return t('pages.monthlyAnalytics.chartAria', { month: monthLong });
    return isPrivacyMode
      ? t('pages.monthlyAnalytics.forecast.chartAria', { date: endOfMonth })
      : t('pages.monthlyAnalytics.forecast.chartAriaAmounts', { spent: money(forecast.spent), expected: money(forecast.expected), date: endOfMonth });
  };
  const awaitingForecast = isForecastLoading && (data.six_month_average?.months_counted ?? 0) >= FORECAST_MIN_MONTHS;

  // ---- Lists ------------------------------------------------------------------------------------
  const largestFirst = (items: { name: string; value: number }[]) => items.sort((a, b) => b.value - a.value);
  const expenseCategories = largestFirst(data.expenses_breakdown.map((item) => ({ name: item.category, value: Number(item.total) })));
  const incomeSources = largestFirst(data.income_breakdown.map((item) => ({ name: item.category, value: Number(item.total) })));

  const spendingTypeLabels: Record<string, string> = {
    Core: t('types.core'),
    Necessary: t('types.necessary'),
    Fun: t('types.fun'),
    Future: t('types.future'),
  };
  const spendingTypes = largestFirst(
    data.spending_type_breakdown.map((item) => ({ name: spendingTypeLabels[item.type] ?? item.type, value: Number(item.amount) })),
  );

  return (
    <>
      <div className="screen-content">
        {header(true)}

        <div className="space-y-10">
          <section aria-label={t('pages.monthlyAnalytics.title')}>
            <MetricGrid plain metrics={metrics} className="grid-cols-2 gap-y-5 sm:grid-cols-3 xl:grid-cols-6" formatAmount={money} />
          </section>

          {awaitingForecast ? (
            <SpendingSkeleton rows={expenseCategories.length} />
          ) : spentTotal > 0 || forecast ? (
            <>
              <SpendingChart
                spent={spent}
                daysInMonth={daysInMonth}
                forecast={forecast}
                formatAxis={(value) => formatNumber(value, { notation: 'compact', maximumFractionDigits: 1 })}
                formatValue={money}
                formatRange={(low, high) =>
                  t('pages.monthlyAnalytics.forecast.range', { low: formatMoneyBare(low, currency), high: money(high) })
                }
                dayLabel={dayLabel}
                labels={{
                  spent: t('pages.monthlyAnalytics.forecast.spent'),
                  expected: t('pages.monthlyAnalytics.forecast.expected'),
                  range: t('pages.monthlyAnalytics.forecast.likelyRange'),
                  usual: t('pages.monthlyAnalytics.forecast.usual'),
                  usualMonth: t('pages.monthlyAnalytics.forecast.usualMonth'),
                }}
                ariaLabel={chartLabel()}
              />
              <CategorySpending spending={expenseCategories} forecast={forecast} />
            </>
          ) : (
            <p className="py-8 text-sm text-muted-foreground">{t('pages.monthlyAnalytics.noSpending')}</p>
          )}

          <div className="grid gap-x-14 gap-y-10 md:grid-cols-2">
            <AmountList title={t('metrics.income')} rows={incomeSources} empty={t('pages.monthlyAnalytics.noIncomeData')} format={money} />
            <AmountList title={t('pages.monthlyAnalytics.spendingType')} rows={spendingTypes} empty={t('pages.monthlyAnalytics.noSpendingTypeData')} format={money} />
          </div>
        </div>
      </div>

      {statement}
    </>
  );
}

interface AmountListProps {
  title: string;
  rows: { name: string; value: number }[];
  empty: string;
  format: (value: number) => string;
}

function AmountList({ title, rows, empty, format }: AmountListProps) {
  return (
    <section className="min-w-0">
      <h2 className="text-lg font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-2">
          {rows.map((row) => (
            <li key={row.name} className="flex min-h-[2.875rem] items-center justify-between gap-3 border-b border-border text-[0.9375rem]">
              <span className="min-w-0 truncate" title={row.name}>{row.name}</span>
              <SensitiveValue className="whitespace-nowrap">{format(row.value)}</SensitiveValue>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
