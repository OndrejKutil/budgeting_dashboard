import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { AXIS_TICK, TOOLTIP_STYLE } from '@/components/analytics/chart-style';
import { FigureParts } from '@/components/data/FigureParts';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import type { YearlyWorthData } from '@/lib/api/types';
import { formatMoneyBare, formatMoneyParts, formatMoneyWhole } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { localDate } from '@/pages/dashboard/transactions/helpers';
import { Section } from './Section';

const CASH = 'hsl(var(--foreground) / 0.16)';
const INVESTMENTS = 'hsl(var(--primary) / 0.55)';

/** Under this share of the chart a one-off makes no visible jump, so there is nothing to explain. */
const VISIBLE_SHARE = 0.08;
/** From this share on, the jump itself leaves room for the text beside it. */
const ROOMY_SHARE = 0.3;

/** Everything the user owned through the year: cash and savings with investments on top. */
export function YearlyWorth({ worth }: { worth: YearlyWorthData }) {
  const { t, formatDate } = useUser();
  const { isPrivacyMode } = usePrivacyMode();

  const { currency } = worth;
  const last = worth.dates.length - 1;
  // The first point is the evening of December 31, which people call January 1.
  const dayOf = (index: number) => {
    const date = localDate(worth.dates[index]);
    return date.getFullYear() < worth.year ? new Date(worth.year, 0, 1) : date;
  };
  const points = worth.dates.map((date, index) => ({
    date,
    index,
    cash: worth.cash[index],
    investments: worth.investments[index] ?? 0,
  }));
  const total = points[last].cash + points[last].investments;
  const start = points[0].cash + points[0].investments;
  const gained = total - start;

  const money = (value: number) => formatMoneyWhole(value, currency);
  const signed = (value: number) => `${value < 0 ? '−' : '+'}${money(Math.abs(value))}`;

  // ---- The largest one-off, written into the empty corner next to the jump it makes ------------
  const top = Math.max(1, ...points.map((point) => point.cash + point.investments));
  const oneOff = worth.largest_one_off;
  const oneOffIndex = oneOff ? worth.dates.indexOf(oneOff.date) : -1;
  const noted = oneOff && oneOffIndex >= 0 && Math.abs(oneOff.amount) >= top * VISIBLE_SHARE ? oneOff : null;
  const x = last > 0 ? oneOffIndex / last : 0;
  // Money in leaves the space before the jump empty, money out the space after it.
  const onLeft = noted && noted.amount < 0 ? x > 0.65 : x >= 0.35;
  const roomy = noted !== null && Math.abs(noted.amount) >= top * ROOMY_SHARE && onLeft === noted.amount > 0;

  const quarters = points.filter(({ date, index }) => index > 20 && index < last - 20 && /-(01|04|07|10)-01$/.test(date)).map(({ index }) => index);
  const axisDay = (index: number) =>
    formatDate(dayOf(index), index === 0 || index === last ? { month: 'short', day: 'numeric' } : { month: 'short' });

  const parts = [
    { key: 'cash', label: t('pages.yearlyAnalytics.cashAndSavings'), color: CASH, now: points[last].cash, before: points[0].cash },
    { key: 'investments', label: t('metrics.investments'), color: INVESTMENTS, now: points[last].investments, before: points[0].investments },
  ];

  return (
    <Section id="yearly-worth" title={t('pages.yearlyAnalytics.worth')}>
      <div className="mt-6 grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_16.25rem]">
        <div className={cn('relative h-[17rem]', isPrivacyMode && 'privacy-chart-values')}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
              <XAxis
                dataKey="index"
                type="number"
                domain={[0, last]}
                ticks={[0, ...quarters, last]}
                tickFormatter={axisDay}
                axisLine={false}
                tickLine={false}
                tick={<EdgeTick last={last} format={axisDay} />}
                interval={0}
                height={28}
              />
              <YAxis hide domain={[(min: number) => Math.min(0, min), (max: number) => (noted && !roomy ? max * 1.35 : max)]} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                itemStyle={{ color: 'hsl(var(--popover-foreground))' }}
                labelFormatter={(index) => formatDate(dayOf(Number(index)), { day: 'numeric', month: 'long' })}
                formatter={(value: number, name: string) => [<SensitiveValue key="value">{money(value)}</SensitiveValue>, name]}
              />
              <Area
                dataKey="cash"
                name={parts[0].label}
                stackId="worth"
                fill={CASH}
                fillOpacity={1}
                stroke={worth.has_investments ? 'none' : 'hsl(var(--foreground))'}
                strokeWidth={2}
                activeDot={false}
                isAnimationActive={false}
              />
              {worth.has_investments && (
                <Area
                  dataKey="investments"
                  name={parts[1].label}
                  stackId="worth"
                  fill={INVESTMENTS}
                  fillOpacity={1}
                  stroke="hsl(var(--foreground))"
                  strokeWidth={2}
                  activeDot={{ r: 3 }}
                  isAnimationActive={false}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
          {noted && (
            <p
              className={cn(
                'pointer-events-none absolute top-1 text-[0.8125rem] leading-snug',
                onLeft ? 'pr-3 text-right' : 'pl-3',
                !roomy && (onLeft ? 'border-r border-foreground/40' : 'border-l border-foreground/40'),
              )}
              style={onLeft ? { right: `${(1 - x) * 100}%`, maxWidth: `${x * 100}%` } : { left: `${x * 100}%`, maxWidth: `${(1 - x) * 100}%` }}
            >
              <span className="block text-muted-foreground">{noted.label}</span>
              <SensitiveValue>{signed(noted.amount)}</SensitiveValue>, {formatDate(localDate(noted.date), { day: 'numeric', month: 'long' })}
            </p>
          )}
        </div>

        <div>
          <p className="whitespace-nowrap text-[2.25rem] font-light leading-[1.1] tracking-[-0.03em] tabular-nums sm:text-[2.5rem]">
            <SensitiveValue><FigureParts parts={formatMoneyParts(total, currency)} currencyScale="0.5em" /></SensitiveValue>
          </p>
          {worth.starts_known && (
            <p className={cn('mt-1 text-[0.8125rem]', gained < 0 ? 'text-destructive' : 'text-success')}>
              <SensitiveValue>
                {t('pages.yearlyAnalytics.sinceStart', {
                  change: signed(gained),
                  date: formatDate(dayOf(0), { day: 'numeric', month: 'long' }),
                })}
              </SensitiveValue>
            </p>
          )}
          {worth.has_investments && (
            <dl className="mt-5">
              {parts.map((part) => (
                <div key={part.key} className="flex justify-between gap-3 border-b border-border pb-3 pt-2.5 text-[0.9375rem]">
                  <dt className="flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: part.color }} />
                    {part.label}
                  </dt>
                  <dd className="whitespace-nowrap text-right tabular-nums">
                    <SensitiveValue>{formatMoneyBare(part.now, currency)}</SensitiveValue>
                    {worth.starts_known && (
                      <span className="block text-[0.8125rem] text-muted-foreground">
                        <SensitiveValue>{t('pages.yearlyAnalytics.fromAmount', { amount: formatMoneyBare(part.before, currency) })}</SensitiveValue>
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </Section>
  );
}

/** Axis label that stays inside the chart at both ends. Recharts fills in the position. */
function EdgeTick({ x, y, payload, last, format }: {
  x?: number; y?: number; payload?: { value: number }; last: number; format: (index: number) => string;
}) {
  if (!payload) return null;
  const anchor = payload.value === 0 ? 'start' : payload.value === last ? 'end' : 'middle';
  return <text x={x} y={y} dy={12} textAnchor={anchor} {...AXIS_TICK}>{format(payload.value)}</text>;
}
