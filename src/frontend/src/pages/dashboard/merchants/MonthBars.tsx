import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';
import { formatMoneyParts } from '@/lib/currency';
import { cn } from '@/lib/utils';

/** The tallest bar, in rem; the values and month names take the rest of the strip. */
const MAX_BAR_REM = 9.375;

/** The amount without its currency, which the heading names once. */
function plainAmount(amount: number, currency: string): string {
  return formatMoneyParts(amount, currency)
    .filter((part) => part.type !== 'currency' && part.type !== 'literal')
    .map((part) => part.value)
    .join('');
}

export interface BarSeries {
  key: string;
  /** Tailwind background class of the bars. */
  className: string;
  /** Names the series in the bars' tooltips. */
  label: string;
}

interface MonthBarsProps {
  months: ({ month: number } & Record<string, number>)[];
  /** One series gets an amount over each bar; several get side-by-side bars with the amounts in tooltips. */
  series: BarSeries[];
  currency: string;
  /** The month still running (1-12), drawn in amber; null in a past year. */
  currentMonth: number | null;
  ariaLabel: string;
}

/** One bar per month (per series) with its amount above it. */
export function MonthBars({ months, series, currency, currentMonth, ariaLabel }: MonthBarsProps) {
  const { formatMonth, formatNumber } = useUser();
  const highest = Math.max(1, ...months.flatMap((m) => series.map((s) => m[s.key])));
  const single = series.length === 1;
  return (
    <ul aria-label={ariaLabel} className="flex h-[13.25rem] items-end gap-1 sm:gap-2.5">
      {months.map((entry) => {
        const { month } = entry;
        const amount = entry[series[0].key];
        return (
          <li key={month} className="flex min-w-0 flex-1 flex-col items-center gap-2 text-[0.625rem] sm:text-[0.8125rem]">
            {single && (
              <SensitiveValue className="order-1 whitespace-nowrap">
                <span className="hidden sm:inline">{plainAmount(amount, currency)}</span>
                {/* Twelve amounts of five digits don't fit across a phone. */}
                <span className="sm:hidden">
                  {Math.abs(amount) < 10000 ? plainAmount(amount, currency) : formatNumber(amount, { notation: 'compact', maximumFractionDigits: 0 })}
                </span>
              </SensitiveValue>
            )}
            <div className="order-2 flex w-full items-end justify-center gap-0.5">
              {series.map((s) => (
                <span
                  key={s.key}
                  aria-hidden="true"
                  title={single ? undefined : `${s.label}: ${plainAmount(entry[s.key], currency)}`}
                  className={cn(
                    'w-full rounded-t-[0.3125rem]',
                    single ? 'max-w-14' : 'max-w-7',
                    single && month === currentMonth ? 'bg-primary' : s.className,
                  )}
                  style={{ height: `${(Math.max(0, entry[s.key]) / highest) * MAX_BAR_REM}rem` }}
                />
              ))}
            </div>
            <span className="order-3 text-muted-foreground">{formatMonth(month - 1, 'short')}</span>
          </li>
        );
      })}
    </ul>
  );
}
