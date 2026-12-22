import { ChevronRight } from 'lucide-react';
import { Link, type To } from 'react-router-dom';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData } from '@/lib/api/types';
import { furthestBelowTarget } from '@/lib/rebalance';
import { SectionHeading } from './SectionHeading';
import type { InvestmentView } from './use-investment-view';

interface Note {
  key: string;
  title: string;
  detail: string;
  figure: string;
  to: To;
}

/** Things to act on, each a link to the tab that explains it. Absent when there is nothing to say. */
export function WorthALook({ data, view }: { data: InvestmentsData; view: InvestmentView }) {
  const nextDeposit = useNextDeposit(data, view);
  const { t } = useUser();
  const notes = [nextDeposit].filter((note) => note !== null);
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
