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

interface MonthBarsProps {
  months: { month: number; amount: number }[];
  currency: string;
  /** The month still running (1-12), drawn in amber; null in a past year. */
  currentMonth: number | null;
  ariaLabel: string;
}

/** One bar per month with its amount above it. */
export function MonthBars({ months, currency, currentMonth, ariaLabel }: MonthBarsProps) {
  const { formatMonth, formatNumber } = useUser();
  const highest = Math.max(1, ...months.map((m) => m.amount));
  return (
    <ul aria-label={ariaLabel} className="flex h-[13.25rem] items-end gap-1 sm:gap-2.5">
      {months.map(({ month, amount }) => (
        <li key={month} className="flex min-w-0 flex-1 flex-col items-center gap-2 text-[0.625rem] sm:text-[0.8125rem]">
          <SensitiveValue className="order-1 whitespace-nowrap">
            <span className="hidden sm:inline">{plainAmount(amount, currency)}</span>
            {/* Twelve amounts of five digits don't fit across a phone. */}
            <span className="sm:hidden">
              {Math.abs(amount) < 10000 ? plainAmount(amount, currency) : formatNumber(amount, { notation: 'compact', maximumFractionDigits: 0 })}
            </span>
          </SensitiveValue>
          <span
            aria-hidden="true"
            className={cn(
              'order-2 w-full max-w-14 rounded-t-[0.3125rem]',
              month === currentMonth ? 'bg-primary' : 'bg-foreground/35',
            )}
            style={{ height: `${(Math.max(0, amount) / highest) * MAX_BAR_REM}rem` }}
          />
          <span className="order-3 text-muted-foreground">{formatMonth(month - 1, 'short')}</span>
        </li>
      ))}
    </ul>
  );
}
