import { Link } from 'react-router-dom';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { shareOf } from './helpers';
import { useInvestmentFormat } from './use-investment-format';
import type { InvestmentView } from './use-investment-view';

const TONES = ['bg-primary', 'bg-foreground/80', 'bg-foreground/55', 'bg-chart-blue', 'bg-foreground/35', 'bg-foreground/20'];

/** One bar split by holding with a row for each; past six, the smallest share one row. */
export function HoldingShares({ data, view }: { data: InvestmentsData; view: InvestmentView }) {
  const { t, formatNumber } = useUser();
  const format = useInvestmentFormat(data.currency);

  const rows = data.holdings.map((holding) => ({
    key: holding.key,
    label: holding.ticker,
    share: shareOf(holding, data.total_value),
  }));
  const merged = rows.length > TONES.length ? rows.splice(TONES.length - 1) : [];
  const restShare = merged.reduce((total, row) => total + row.share, 0);
  const shares = [...rows.map((row) => row.share), ...(merged.length > 0 ? [restShare] : [])];

  const line = (label: string, share: number, tone: string) => (
    <span className="flex items-center gap-2.5 py-2.5 text-[0.875rem]">
      <i className={cn('h-2 w-2 shrink-0 rounded-full', tone)} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="tabular-nums text-muted-foreground">
        <SensitiveValue>{format.percent(share / 100)}</SensitiveValue>
      </span>
    </span>
  );

  return (
    <>
      <div className="mt-[1.125rem] flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {shares.map((share, index) => (
          <i key={TONES[index]} className={cn('block h-full min-w-[0.1875rem]', TONES[index])} style={{ flexGrow: share, flexBasis: 0 }} />
        ))}
      </div>
      <ul className="mt-2.5">
        {rows.map((row, index) => (
          <li key={row.key} className="border-b border-border">
            {line(row.label, row.share, TONES[index])}
          </li>
        ))}
        {merged.length > 0 && (
          <li className="border-b border-border">
            <Link to={view.linkTo('holdings')} className="block text-muted-foreground hover:text-foreground">
              {line(t('pages.investments.andMore', { count: formatNumber(merged.length) }), restShare, TONES[TONES.length - 1])}
            </Link>
          </li>
        )}
      </ul>
    </>
  );
}
