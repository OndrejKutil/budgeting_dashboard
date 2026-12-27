import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { AXIS_TICK, GRID_STROKE, TOOLTIP_STYLE } from '@/components/analytics/chart-style';
import { MonthlyBreakdownTable, type MonthlyBreakdownRow } from '@/components/analytics/MonthlyBreakdownTable';
import { SwatchLegend } from '@/components/data/SwatchLegend';
import { TextTabs } from '@/components/data/TextTabs';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import { CHART_COLORS } from '@/lib/chart-colors';
import { cn } from '@/lib/utils';
import { Section } from './Section';

/**
 * Gutter reserved for money axis ticks. Compact ticks still run to ~11 characters
 * ("1,3 mil. Kč"), and the chart margins must not use a negative `left` against this or
 * the labels get clipped back into the plot.
 */
const MONEY_AXIS_WIDTH = 80;

type View = 'flow' | 'wealth' | 'profit' | 'cashflow';
type Series = { key: 'income' | 'expenses' | 'savings' | 'investments' | 'profit' | 'cashflow'; label: string; color: string };

export interface YearRecord {
  key: string;
  label: string;
  month: string;
  value: string;
}

interface YearMonthsProps {
  rows: MonthlyBreakdownRow[];
  records: YearRecord[];
  monthHref: (month: string) => string | null;
  monthShort: (month: string) => string;
  monthLong: (month: string) => string;
}

/** The year by months: one chart with a choice of figures, the records, and every number behind them. */
export function YearMonths({ rows, records, monthHref, monthShort, monthLong }: YearMonthsProps) {
  const { t, formatCurrency, formatCurrencyCompact } = useUser();
  const { isPrivacyMode } = usePrivacyMode();
  const navigate = useNavigate();
  const [view, setView] = useState<View>('flow');

  const openMonth = (month: string) => {
    const href = monthHref(month);
    if (href) navigate(href);
  };

  const series: Record<View, Series[]> = {
    flow: [
      { key: 'income', label: t('metrics.income'), color: CHART_COLORS.income },
      { key: 'expenses', label: t('metrics.expenses'), color: CHART_COLORS.expense },
    ],
    wealth: [
      { key: 'savings', label: t('metrics.saved'), color: CHART_COLORS.savings },
      { key: 'investments', label: t('metrics.invested'), color: CHART_COLORS.investment },
    ],
    profit: [{ key: 'profit', label: t('metrics.profit'), color: CHART_COLORS.income }],
    cashflow: [{ key: 'cashflow', label: t('metrics.cashFlow'), color: CHART_COLORS.income }],
  };
  const shown = series[view];

  return (
    <Section
      id="yearly-months"
      title={t('pages.yearlyAnalytics.months')}
      aside={(
        <TextTabs
          label={t('pages.yearlyAnalytics.chart')}
          value={view}
          onChange={setView}
          options={[
            { value: 'flow', label: t('pages.yearlyAnalytics.incomeAndExpenses') },
            { value: 'wealth', label: t('pages.yearlyAnalytics.savedAndInvested') },
            { value: 'profit', label: t('metrics.profit') },
            { value: 'cashflow', label: t('metrics.cashFlow') },
          ]}
        />
      )}
    >
      <div className={cn('mt-6 h-[18rem]', isPrivacyMode && 'privacy-chart-values')}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={rows}
            barGap={2}
            barCategoryGap="28%"
            margin={{ top: 5, right: 0, left: 0, bottom: 0 }}
            onClick={(event) => event?.activeLabel && openMonth(String(event.activeLabel))}
            style={{ cursor: 'pointer' }}
          >
            <CartesianGrid vertical={false} stroke={GRID_STROKE} />
            <XAxis dataKey="month" axisLine={false} tickLine={false} tick={AXIS_TICK} tickFormatter={monthShort} dy={8} />
            <YAxis axisLine={false} tickLine={false} tick={AXIS_TICK} tickFormatter={formatCurrencyCompact} width={MONEY_AXIS_WIDTH} />
            <Tooltip
              cursor={{ fill: 'hsl(var(--foreground) / 0.05)' }}
              contentStyle={TOOLTIP_STYLE}
              itemStyle={{ color: 'hsl(var(--popover-foreground))' }}
              labelFormatter={(label) => monthLong(String(label))}
              labelStyle={{ color: 'hsl(var(--muted-foreground))', marginBottom: '0.25rem' }}
              formatter={(value: number, name: string) => [<SensitiveValue key="value">{formatCurrency(value)}</SensitiveValue>, name]}
            />
            <ReferenceLine y={0} stroke="hsl(var(--foreground) / 0.2)" strokeWidth={1} />
            {shown.map(({ key, label, color }) => (
              <Bar key={key} dataKey={key} name={label} fill={color} maxBarSize={22} radius={2} isAnimationActive={false}>
                {/* A single figure says by its colour whether the month ended above or below zero. */}
                {shown.length === 1 && rows.map((row) => (
                  <Cell key={row.month} fill={row[key] < 0 ? CHART_COLORS.expense : color} />
                ))}
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {shown.length > 1 && <SwatchLegend items={shown} className="mt-3" />}

      <dl className="mt-8 grid gap-x-8 gap-y-5 sm:grid-cols-3">
        {records.map((record) => {
          const href = monthHref(record.month);
          return (
            <div key={record.key} className="min-w-0 border-t border-border pt-3">
              <dt className="text-[0.8125rem] text-muted-foreground">{record.label}</dt>
              <dd className="mt-0.5">
                {href ? (
                  <Link to={href} className="rounded-sm text-[1.125rem] tracking-[-0.01em] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {monthLong(record.month)}
                  </Link>
                ) : '—'}
                {href && (
                  <span className="block text-[0.8125rem] tabular-nums text-muted-foreground"><SensitiveValue>{record.value}</SensitiveValue></span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      <div className="mt-8">
        <MonthlyBreakdownTable
          rows={rows}
          formatCurrency={formatCurrency}
          onMonthClick={openMonth}
          monthLabel={monthLong}
          labels={{
            month: t('analytics.month'),
            income: t('metrics.income'),
            expenses: t('metrics.expenses'),
            savings: t('metrics.saved'),
            investments: t('metrics.invested'),
            profit: t('metrics.profit'),
            cashFlow: t('metrics.cashFlow'),
            total: t('analytics.total'),
          }}
        />
      </div>
    </Section>
  );
}
