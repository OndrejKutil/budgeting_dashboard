import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';

import { AXIS_TICK, TOOLTIP_STYLE } from '@/components/analytics/chart-style';
import { SplitBar } from '@/components/data/SplitBar';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import type { YearlyAnalyticsData } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { Section } from './Section';

const KINDS = [
  { key: 'core', tone: 'strong', color: 'hsl(var(--foreground) / 0.45)' },
  { key: 'necessary', tone: 'medium', color: 'hsl(var(--foreground) / 0.25)' },
  { key: 'fun', tone: 'soft', color: 'hsl(var(--foreground) / 0.14)' },
  { key: 'future', tone: 'accent', color: 'hsl(var(--primary))' },
] as const;

interface YearBalanceProps {
  data: YearlyAnalyticsData;
  monthShort: (month: string) => string;
  monthLong: (month: string) => string;
}

/** How the money split between core, necessary, fun and the future: over the year and in each month. */
export function YearBalance({ data, monthShort, monthLong }: YearBalanceProps) {
  const { t, formatCurrency, formatNumber } = useUser();
  const { isPrivacyMode } = usePrivacyMode();

  const balance = data.spending_balance;
  const shares = { core: balance.core_share_pct, necessary: balance.necessary_share_pct, fun: balance.fun_share_pct, future: balance.future_share_pct };
  const months = data.months.map((month, index) => ({
    month,
    core: data.monthly_core_expense[index] || 0,
    necessary: data.monthly_necessary_expense[index] || 0,
    fun: data.monthly_fun_expense[index] || 0,
    future: data.monthly_future_expense[index] || 0,
  }));

  return (
    <Section
      id="yearly-balance"
      title={t('pages.yearlyAnalytics.balance')}
      aside={<span className="pb-2 text-[0.8125rem] text-muted-foreground sm:pb-0">{t('pages.yearlyAnalytics.targetBalance')}</span>}
    >
      <div className="mt-6 grid gap-x-14 gap-y-8 lg:grid-cols-2">
        <SplitBar
          segments={KINDS.map(({ key, tone }) => ({
            key,
            tone,
            label: t(`types.${key}`),
            value: shares[key],
            percent: formatNumber(shares[key] / 100, { style: 'percent', maximumFractionDigits: 1 }),
          }))}
        />
        <div className={cn('h-[12rem]', isPrivacyMode && 'privacy-chart-values')}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={months} stackOffset="expand" margin={{ top: 0, right: 0, left: 0, bottom: 0 }}>
              <XAxis dataKey="month" axisLine={false} tickLine={false} tick={AXIS_TICK} tickFormatter={monthShort} interval="equidistantPreserveStart" dy={4} />
              <Tooltip
                cursor={{ fill: 'hsl(var(--foreground) / 0.05)' }}
                contentStyle={TOOLTIP_STYLE}
                itemStyle={{ color: 'hsl(var(--popover-foreground))' }}
                labelFormatter={(label) => monthLong(String(label))}
                formatter={(value: number, name: string) => [<SensitiveValue key="value">{formatCurrency(value)}</SensitiveValue>, name]}
              />
              {/* 1px background stroke = the gap that separates touching segments. */}
              {KINDS.map(({ key, color }) => (
                <Bar key={key} dataKey={key} name={t(`types.${key}`)} stackId="a" fill={color} stroke="hsl(var(--background))" strokeWidth={1} isAnimationActive={false} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </Section>
  );
}
