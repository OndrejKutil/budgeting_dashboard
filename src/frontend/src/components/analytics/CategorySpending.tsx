import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';
import type { SpendingForecast } from '@/lib/api/types/base';
import { formatMoneyBare, formatMoneyParts } from '@/lib/currency';
import { cn } from '@/lib/utils';

/** The longest bar ends here (in %), so its mark doesn't touch the edge. */
const BAR_END = 99;

/**
 * Rounds an estimate to about three digits of the month's total (hundreds up to 200 000), because
 * the last digits would only look exact. Amounts much smaller than that keep one digit more.
 * Never less than what is already spent.
 */
function roundExpected(value: number, spent: number, total: number): number {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, total / 2))) - 2);
  const fine = value < 5 * step ? Math.max(1, step / 10) : step;
  const rounded = Math.round(value / fine) * fine;
  return rounded < spent ? Math.ceil(spent / step) * step : rounded;
}

interface CategorySpendingProps {
  /** Largest first. */
  spending: { name: string; value: number }[];
  /** With it, every category also shows what is expected by the end of the month. */
  forecast?: SpendingForecast | null;
}

/**
 * Every spending category once: a bar, the amount, its share of the total and what is expected.
 * On a phone a month with a forecast leaves the share out.
 */
export function CategorySpending({ spending, forecast }: CategorySpendingProps) {
  const { t, currency, formatNumber } = useUser();
  const amount = (value: number) => formatMoneyBare(value, currency);

  const percent = (value: number) => formatNumber(value, { style: 'percent', maximumFractionDigits: 1 });
  const total = spending.reduce((sum, item) => sum + item.value, 0);
  const rows = forecast
    ? forecast.categories.map((item) => {
        const settled = item.kind === 'done' || item.kind === 'fixed';
        const expected = settled ? item.expected : roundExpected(item.expected, item.spent, forecast.expected);
        return { name: item.category, spent: item.spent, open: !settled, end: expected };
      })
    : spending.map((item) => ({ name: item.name, spent: item.value, open: true, end: item.value }));

  // A paid rent would squeeze every category that is still open, so its bar is cut off instead.
  const open = rows.filter((row) => row.open);
  const scale = Math.max(1, ...(open.length > 0 ? open : rows).map((row) => row.end));
  const at = (value: number) => `${Math.min(BAR_END, Math.max(0, (value / scale) * BAR_END))}%`;

  const symbol = formatMoneyParts(0, currency, 0).find((part) => part.type === 'currency')?.value ?? currency;
  const columns = cn(
    'grid grid-cols-[minmax(0,1fr)_auto_auto] md:gap-x-6',
    forecast
      ? 'md:grid-cols-[minmax(0,1.1fr)_minmax(0,3fr)_6rem_4rem_6.875rem]'
      : 'md:grid-cols-[minmax(0,1.1fr)_minmax(0,3fr)_6rem_4rem]',
  );
  const slash = <span className="text-muted-foreground md:hidden" aria-hidden="true">&nbsp;/ </span>;

  return (
    <section>
      <div className={cn(columns, 'items-baseline border-b border-foreground/30 pb-2.5 text-[0.8125rem] text-muted-foreground')}>
        <h2 className="text-lg font-medium text-foreground md:col-span-2">{t('pages.monthlyAnalytics.categories')}</h2>
        <span className="text-right">
          {t('pages.monthlyAnalytics.forecast.spent')}<span className={forecast ? 'max-md:hidden' : undefined}>, {symbol}</span>
        </span>
        <span className={cn('text-right', forecast && 'max-md:hidden')}>{slash}{t('analytics.share')}</span>
        {forecast && (
          <span className="text-right text-primary">{slash}{t('pages.monthlyAnalytics.forecast.expected')}, {symbol}</span>
        )}
      </div>
      <ul aria-label={t('pages.monthlyAnalytics.categories')}>
        {rows.map((row) => (
          <li key={row.name} className={cn(columns, 'items-center border-b border-border pb-2 pt-3 text-[0.9375rem] md:min-h-[3.125rem] md:py-0')}>
            <span className="min-w-0 truncate" title={row.name}>{row.name}</span>
            <span className="relative order-last col-span-3 mt-1 block h-4 md:order-none md:col-span-1 md:mt-0" aria-hidden="true">
              {forecast && <span className="absolute left-0 top-1.5 h-1 rounded-full bg-primary/25" style={{ width: at(row.end) }} />}
              <span className="absolute left-0 top-1.5 h-1 rounded-full bg-foreground/80" style={{ width: at(row.spent) }} />
              {forecast && (
                <span
                  className="absolute top-px h-3.5 w-[0.1875rem] -translate-x-1/2 rounded-full bg-primary"
                  style={{ left: at(row.end) }}
                />
              )}
            </span>
            <span className="whitespace-nowrap text-right">
              <span className="sr-only">{t('pages.monthlyAnalytics.forecast.spent')} </span>
              <SensitiveValue>{amount(row.spent)}</SensitiveValue>
            </span>
            <span className={cn('whitespace-nowrap text-right text-muted-foreground', forecast && 'max-md:hidden')}>
              {slash}
              <span className="sr-only">{t('analytics.share')} </span>
              <SensitiveValue>{percent(total > 0 ? row.spent / total : 0)}</SensitiveValue>
            </span>
            {forecast && (
              <span className="whitespace-nowrap text-right text-muted-foreground">
                {slash}
                <span className="sr-only">{t('pages.monthlyAnalytics.forecast.expected')} </span>
                <SensitiveValue>{amount(row.end)}</SensitiveValue>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
