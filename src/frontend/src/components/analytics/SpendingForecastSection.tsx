import type { ReactNode } from 'react';
import { ForecastChart } from '@/components/analytics/ForecastChart';
import { FigureParts } from '@/components/data/BigFigure';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import type { ForecastCategory, SpendingForecast, SpendingForecastData } from '@/lib/api/types/base';
import { CATEGORY_CHART_COLORS } from '@/lib/chart-colors';
import { formatMoneyBare, formatMoneyParts, formatMoneyWhole } from '@/lib/currency';

/** The longest range ends here (in %), so its edge doesn't touch the end of the track. */
const BAR_END = 98;
/** The backtest day the "How good is it?" text speaks about. */
const MIDDLE_OF_MONTH = 15;

/**
 * Rounds estimates to about three digits of the month's total (hundreds up to 200 000): the last
 * digits would only look exact. Amounts much smaller than that keep one digit more.
 */
function estimateFormat(total: number, currency: string) {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, total / 2))) - 2);
  const round = (value: number) => {
    const fine = value < 5 * step ? Math.max(1, step / 10) : step;
    return Math.round(value / fine) * fine;
  };
  /** Never rounded below what is already spent. */
  const atLeast = (value: number, spent: number) => (round(value) < spent ? Math.ceil(spent / step) * step : round(value));
  return {
    round,
    atLeast,
    range: (low: number, high: number, spent: number) => {
      const from = atLeast(low, spent);
      return { low: formatMoneyBare(from, currency), high: Math.max(from, round(high)) };
    },
  };
}

interface SpendingForecastSectionProps {
  data: SpendingForecastData;
  forecast: SpendingForecast;
  /** Category names in the order the rest of the page ranks them, so their dots match. */
  ranking: string[];
}

/** Where the month is heading: expected total and range, a chart, every category, and how good past forecasts were. */
export function SpendingForecastSection({ data, forecast, ranking }: SpendingForecastSectionProps) {
  const { t, currency, locale, formatDate, formatNumber } = useUser();
  const { isPrivacyMode } = usePrivacyMode();

  const lastDay = new Date(data.year, data.month, 0);
  const dayLabel = (day: number) => formatDate(new Date(data.year, data.month - 1, day), { month: 'short', day: 'numeric' });
  const endLong = formatDate(lastDay, { month: 'long', day: 'numeric' });
  const money = (value: number) => formatMoneyWhole(value, currency);

  const estimate = estimateFormat(forecast.expected, currency);
  const totalRange = estimate.range(forecast.low, forecast.high, forecast.spent);
  const difference = forecast.expected - forecast.usual;
  const usualLine =
    Math.abs(difference) < 0.01 * forecast.usual
      ? t('pages.monthlyAnalytics.forecast.likeUsual')
      : t(`pages.monthlyAnalytics.forecast.${difference < 0 ? 'lessThanUsual' : 'moreThanUsual'}`, { amount: money(Math.abs(difference)) });

  const chart = (
    <ForecastChart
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
        usual: t('pages.monthlyAnalytics.forecast.usualMonth'),
      }}
      ariaLabel={
        isPrivacyMode
          ? t('pages.monthlyAnalytics.forecast.chartAria', { date: endLong })
          : t('pages.monthlyAnalytics.forecast.chartAriaAmounts', {
              spent: money(forecast.spent),
              expected: money(forecast.expected),
              date: endLong,
            })
      }
    />
  );

  // ---- Categories ---------------------------------------------------------------------------------
  const open = forecast.categories.filter((c) => c.kind === 'range' || c.kind === 'average');
  // A finished rent would squeeze every category that is still open, so it is cut off instead.
  const scale = Math.max(1, ...(open.length > 0 ? open : forecast.categories).map((c) => c.high));
  const order = [...ranking, ...forecast.categories.map((c) => c.category).filter((name) => !ranking.includes(name))];
  const rows = forecast.categories.map((c) => {
    const exact = c.kind === 'done' || c.kind === 'fixed';
    const range = estimate.range(c.low, c.high, c.spent);
    const notes: Record<ForecastCategory['kind'], string> = {
      done: c.spent > 0 ? t('pages.monthlyAnalytics.forecast.done') : '',
      fixed: t('pages.monthlyAnalytics.forecast.fixed'),
      average: t('pages.monthlyAnalytics.forecast.average'),
      range: t('pages.monthlyAnalytics.forecast.range', { low: range.low, high: formatMoneyBare(range.high, currency) }),
    };
    return {
      ...c,
      expectedText: money(exact ? c.expected : estimate.atLeast(c.expected, c.spent)),
      note: notes[c.kind],
      color: CATEGORY_CHART_COLORS[order.indexOf(c.category) % CATEGORY_CHART_COLORS.length],
    };
  });

  const bar = (c: ForecastCategory) => {
    const at = (value: number) => Math.min(BAR_END, (value / scale) * BAR_END);
    return (
      <span
        role="img"
        aria-label={
          isPrivacyMode
            ? c.category
            : t('pages.monthlyAnalytics.forecast.barAria', {
                spent: formatMoneyBare(c.spent, currency),
                expected: formatMoneyBare(c.expected, currency),
                low: formatMoneyBare(c.low, currency),
                high: money(c.high),
              })
        }
        className="relative block h-[1.125rem]"
      >
        <span className="absolute inset-x-0 top-[0.4375rem] h-1 rounded-full bg-border" />
        <span
          className="absolute top-[0.4375rem] h-1 bg-primary/45"
          style={{ left: `${at(c.low)}%`, width: `${at(c.high) - at(c.low)}%` }}
        />
        <span className="absolute left-0 top-[0.4375rem] h-1 rounded-full bg-foreground/80" style={{ width: `${at(c.spent)}%` }} />
        <span
          className="absolute top-[0.125rem] h-[0.875rem] w-[0.1875rem] -translate-x-1/2 rounded-full bg-primary"
          style={{ left: `${at(c.expected)}%` }}
        />
      </span>
    );
  };

  const middle = data.backtest.days.find((d) => d.day === MIDDLE_OF_MONTH);
  const plural = new Intl.PluralRules(locale).select(data.backtest.months);
  const checkedKey = plural === 'one' ? 'checkedOne' : plural === 'few' ? 'checkedFew' : 'checkedMany';

  const sample = (className: string) => <span className={`inline-block ${className}`} aria-hidden="true" />;
  const legend: [string, ReactNode][] = [
    [t('pages.monthlyAnalytics.forecast.spent'), sample('w-[1.125rem] border-t-2 border-foreground')],
    [t('pages.monthlyAnalytics.forecast.expected'), sample('w-[1.125rem] border-t-2 border-dashed border-primary')],
    [t('pages.monthlyAnalytics.forecast.likelyRange'), sample('h-2.5 w-[1.125rem] rounded-sm bg-primary/30')],
    [t('pages.monthlyAnalytics.forecast.usualMonth'), sample('w-[1.125rem] border-t-2 border-dashed border-muted-foreground/60')],
  ];

  return (
    <div className="flex flex-col gap-6 md:gap-10">
      <section aria-label={t('pages.monthlyAnalytics.forecast.title')} className="flex min-w-0 flex-col gap-6 md:gap-[1.125rem]">
        <div className="md:hidden">
          <div className="text-sm text-muted-foreground">
            {t('pages.monthlyAnalytics.forecast.expectedBy', { date: dayLabel(lastDay.getDate()) })}
          </div>
          <div className="whitespace-nowrap text-[2.875rem] font-light leading-[1.15] tracking-[-0.04em] text-primary">
            <SensitiveValue>
              <FigureParts parts={formatMoneyParts(forecast.expected, currency, 0)} currencyScale="0.48em" />
            </SensitiveValue>
          </div>
          <div className="text-sm text-muted-foreground">
            <SensitiveValue>{t('pages.monthlyAnalytics.forecast.mostLikely', { low: totalRange.low, high: money(totalRange.high) })}</SensitiveValue>
          </div>
        </div>

        <div className="hidden flex-wrap items-end justify-between gap-3 md:flex">
          <div>
            <h2 className="text-lg font-medium">{t('pages.monthlyAnalytics.forecast.title')}</h2>
            <p className="mt-1 max-w-[45rem] text-sm text-muted-foreground">
              <SensitiveValue className="inline">
                {t('pages.monthlyAnalytics.forecast.summary', {
                  amount: money(forecast.expected),
                  date: endLong,
                  low: totalRange.low,
                  high: money(totalRange.high),
                })}{' '}
                {usualLine}
              </SensitiveValue>
            </p>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[0.8125rem] text-muted-foreground">
            {legend.map(([label, mark]) => (
              <span key={label} className="inline-flex items-center gap-2">
                {mark}
                {label}
              </span>
            ))}
          </div>
        </div>

        {chart}
      </section>

      <section>
        <h2 className="border-b border-foreground/30 pb-2.5 text-lg font-medium">
          {t('pages.monthlyAnalytics.forecast.byCategory')}
          <span className="ml-2.5 text-[0.8125rem] font-normal text-muted-foreground">
            <span className="max-md:hidden">{t('pages.monthlyAnalytics.forecast.expectedAtMonthEnd')}</span>
            <span className="md:hidden">{t('pages.monthlyAnalytics.forecast.expected')}</span>
          </span>
        </h2>

        <ul className="md:hidden">
          {rows.map((row) => (
            <li key={row.category} className="border-b border-border pb-2 pt-3">
              <span className="flex justify-between gap-3 text-[0.9375rem]">
                <span className="min-w-0 truncate">{row.category}</span>
                <span className="whitespace-nowrap">
                  <SensitiveValue>{row.expectedText}</SensitiveValue>
                </span>
              </span>
              <span className="block pt-1">{bar(row)}</span>
            </li>
          ))}
        </ul>

        <div className="hidden md:block">
          <Table aria-label={t('pages.monthlyAnalytics.forecast.tableAria')} className="table-fixed">
            <TableHeader>
              <TableRow className="hover:bg-transparent [&>th]:py-3">
                <TableHead className="w-[22%]">{t('common.category')}</TableHead>
                <TableHead className="w-[15%]">{t('pages.monthlyAnalytics.forecast.soFar')}</TableHead>
                <TableHead className="w-[29%]" />
                <TableHead className="w-[20%]">{t('pages.monthlyAnalytics.forecast.expected')}</TableHead>
                <TableHead className="w-[14%] text-right">{t('pages.monthlyAnalytics.forecast.usualMonth')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="[&_tr:last-child]:border-b">
              {rows.map((row) => (
                <TableRow key={row.category} className="[&>td]:py-3">
                  <TableCell>
                    <span className="flex min-w-0 items-center gap-2 text-[0.9375rem]" title={row.category}>
                      <span
                        className="h-[0.375rem] w-[0.375rem] shrink-0 rounded-full"
                        style={{ backgroundColor: row.color }}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 truncate">{row.category}</span>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <SensitiveValue>{money(row.spent)}</SensitiveValue>
                  </TableCell>
                  <TableCell>
                    <span className="block max-w-[18.75rem]">{bar(row)}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className="block text-[0.9375rem]">
                      <SensitiveValue>{row.expectedText}</SensitiveValue>
                    </span>
                    {row.note && (
                      <span className="block text-[0.8125rem] text-muted-foreground">
                        <SensitiveValue disabled={row.kind !== 'range'}>{row.note}</SensitiveValue>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <SensitiveValue>{money(row.usual)}</SensitiveValue>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      {middle && (
        <p className="max-w-[47.5rem] text-[0.8125rem] leading-[1.55] text-muted-foreground">
          <b className="font-medium text-foreground">{t('pages.monthlyAnalytics.forecast.howGood')}</b>{' '}
          <SensitiveValue className="inline">
            {t(`pages.monthlyAnalytics.forecast.${checkedKey}`, { count: data.backtest.months, miss: money(estimate.round(middle.miss)) })}{' '}
            {t('pages.monthlyAnalytics.forecast.averageMissed', { miss: money(estimate.round(middle.average_miss)) })}
          </SensitiveValue>{' '}
          {t('pages.monthlyAnalytics.forecast.littleHistory')}
        </p>
      )}
    </div>
  );
}

/** Holds the forecast's place while it loads, so the rest of the page doesn't move. */
export function SpendingForecastSkeleton({ rows }: { rows: number }) {
  const { t } = useUser();
  return (
    <div role="status" aria-label={t('pages.monthlyAnalytics.forecast.loading')} className="flex flex-col gap-6 md:gap-10">
      <div className="flex flex-col gap-6 md:gap-[1.125rem]">
        <div>
          <Skeleton className="h-[1.25rem] w-[9rem] md:h-[1.75rem] md:w-[15rem]" />
          <Skeleton className="mt-1 h-[3.25rem] w-[13rem] md:h-[1.25rem] md:w-[30rem]" />
          <Skeleton className="mt-1 h-[1.25rem] w-[14rem] md:hidden" />
        </div>
        <Skeleton className="h-[12.5rem] w-full md:h-[18.75rem]" />
      </div>
      <div>
        <Skeleton className="mb-3 h-[1.75rem] w-[8rem] md:mb-[3.25rem]" />
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex h-[4.0625rem] items-center justify-between border-b border-border">
            <Skeleton className="h-[1rem] w-[7rem]" />
            <Skeleton className="h-[1rem] w-[5rem]" />
          </div>
        ))}
      </div>
      <Skeleton className="h-[6.25rem] w-full max-w-[47.5rem] md:h-[2.5rem]" />
    </div>
  );
}
