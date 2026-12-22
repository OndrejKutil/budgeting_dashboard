import { Pencil } from 'lucide-react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';
import type { InvestmentHolding, InvestmentsData } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { shareOf, toneOf } from './helpers';
import { useInvestmentFormat } from './use-investment-format';

interface HoldingRowsProps {
  data: InvestmentsData;
  limit?: number;
  /** Makes typed-in holdings open for editing. */
  onEdit?: (holding: InvestmentHolding) => void;
}

/** Holdings on phones: the name and its share on the left, the value and gain on the right. */
export function HoldingRows({ data, limit, onEdit }: HoldingRowsProps) {
  const { t } = useUser();
  const format = useInvestmentFormat(data.currency);

  return (
    <ul>
      {data.holdings.slice(0, limit).map((holding) => {
        const editable = onEdit && holding.source === 'manual';
        const share = format.percent(shareOf(holding, data.total_value) / 100);
        const row = (
          <>
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-[0.9375rem] font-medium">
                <span className="truncate">{holding.ticker}</span>
                {editable && <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
              </span>
              <span className="block truncate text-[0.8125rem] text-muted-foreground">
                <SensitiveValue>{share}</SensitiveValue>
                {holding.target_pct !== null && ` · ${t('pages.investments.target', { percent: format.target(holding.target_pct) })}`}
              </span>
            </span>
            <span className="text-right">
              <span className="block text-[0.9375rem]">
                <SensitiveValue>{format.money(holding.value)}</SensitiveValue>
              </span>
              <span className={cn('block text-[0.8125rem]', onEdit ? toneOf(holding.gain) : 'text-muted-foreground')}>
                <SensitiveValue>{format.signedMoney(holding.gain)}</SensitiveValue>
              </span>
            </span>
          </>
        );
        const layout = 'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5 text-left tabular-nums';
        return (
          <li key={holding.key} className="border-b border-border">
            {editable ? (
              <button
                type="button"
                className={cn(layout, 'rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
                aria-label={t('pages.investments.editHolding', { name: holding.ticker })}
                onClick={() => onEdit(holding)}
              >
                {row}
              </button>
            ) : (
              <div className={layout}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
