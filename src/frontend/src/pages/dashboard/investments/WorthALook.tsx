import { useMemo, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link, type To } from 'react-router-dom';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData } from '@/lib/api/types';
import { forecast } from '@/lib/investments/forecast';
import { furthestBelowTarget } from '@/lib/rebalance';
import { SectionHeading } from './SectionHeading';
import { useForecastSettings } from './use-forecast-settings';
import type { InvestmentView } from './use-investment-view';
import { useScenarioFormat } from './use-scenario-format';
import { SOON_DAYS, daysUntil, localDay, useTaxOverview } from './use-tax-overview';

interface Note {
  key: string;
  title: ReactNode;
  detail: ReactNode;
  figure: string;
  to: To;
}

/** Things to act on, each a link to the tab that explains it. Absent when there is nothing to say. */
export function WorthALook({ data, view }: { data: InvestmentsData; view: InvestmentView }) {
  const forecastChance = useForecastChance(data, view);
  const nextDeposit = useNextDeposit(data, view);
  const taxFreeSoon = useTaxFreeSoon(view);
  const { t } = useUser();
  const notes = [forecastChance, nextDeposit, taxFreeSoon].filter((note) => note !== null);
  if (notes.length === 0) return null;

  return (
    <section aria-labelledby="invest-look">
      <SectionHeading id="invest-look">{t('pages.investments.worthALook')}</SectionHeading>
      <ul>
        {notes.map((note) => (
          <li key={note.key} className="border-b border-border">
            <Link
              to={note.to}
              className="group flex items-center gap-4 rounded-sm py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[0.9375rem] font-medium">{note.title}</span>
                <span className="block text-[0.8125rem] text-muted-foreground">{note.detail}</span>
              </span>
              <span className="whitespace-nowrap text-[1.0625rem] tabular-nums">{note.figure}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function useNextDeposit(data: InvestmentsData, view: InvestmentView): Note | null {
  const { t, formatNumber } = useUser();
  const below = furthestBelowTarget(
    data.holdings.map((holding) => ({ value: holding.value, target: holding.target_pct ?? 0 })),
  ).map((index) => data.holdings[index].ticker);
  if (below.length === 0) return null;

  return {
    key: 'deposit',
    title: t('pages.investments.nextDeposit'),
    detail:
      below.length === 1
        ? t('pages.investments.oneBelowTarget', { name: below[0] })
        : t('pages.investments.twoBelowTarget', { first: below[0], second: below[1] }),
    figure: t('pages.investments.toBuy', { count: formatNumber(below.length) }),
    to: view.linkTo('holdings', 'buy'),
  };
}

/** The chance on the Forecast tab, with the same deposit, years and target. */
function useForecastChance(data: InvestmentsData, view: InvestmentView): Note | null {
  const { t } = useUser();
  const { money, percent } = useScenarioFormat(data.currency);
  const { isLoading, deposit, years, target } = useForecastSettings(data.currency, data.total_value);
  const chance = useMemo(
    () => (isLoading ? null : forecast({ value: data.total_value, deposit, years, target }).chance),
    [isLoading, data.total_value, deposit, years, target],
  );
  if (chance === null) return null;

  return {
    key: 'forecast',
    title: (
      <SensitiveValue>
        {t('pages.investments.reachingTarget', { amount: money(target), year: new Date().getFullYear() + years })}
      </SensitiveValue>
    ),
    detail: <SensitiveValue>{t('pages.investments.withDeposit', { amount: money(deposit) })}</SensitiveValue>,
    figure: t('pages.investments.chance', { percent: percent(Math.round(chance * 100) / 100) }),
    to: view.linkTo('forecast'),
  };
}

/** The next purchase that passes three years, once it is close. */
function useTaxFreeSoon(view: InvestmentView): Note | null {
  const { t, locale, formatDate, formatNumber } = useUser();
  const { data: tax } = useTaxOverview();
  const next = tax?.next_tax_free[0];
  if (!next) return null;
  const days = daysUntil(next.date);
  if (days > SOON_DAYS) return null;
  const form = ({ one: 'One', few: 'Few' } as const)[new Intl.PluralRules(locale).select(days) as 'one' | 'few'] ?? 'Many';

  return {
    key: 'tax',
    title: t('pages.investments.taxFreeSoon'),
    detail: (
      <SensitiveValue>
        {t('pages.investments.passesThreeYears', {
          quantity: formatNumber(next.quantity, { maximumFractionDigits: 4 }),
          name: next.ticker,
          date: formatDate(localDay(next.date), { day: 'numeric', month: 'short' }),
        })}
      </SensitiveValue>
    ),
    figure: t(`pages.investments.days${form}`, { count: days }),
    to: view.linkTo('tax'),
  };
}
