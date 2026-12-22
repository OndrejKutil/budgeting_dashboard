import { useUser } from '@/contexts/user-context';
import { useUrlState } from '@/hooks/use-url-state';
import type { InvestmentsData } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { AddHoldingScenario } from './AddHoldingScenario';
import { CompareStrategies } from './CompareStrategies';

export function WhatIfTab({ data }: { data: InvestmentsData }) {
  const { t } = useUser();
  const [view, setView] = useUrlState<string>('whatif', 'add');
  const comparing = view === 'compare';
  const views = [
    { key: 'add', label: t('pages.investmentScenarios.addHolding'), active: !comparing },
    { key: 'compare', label: t('pages.investmentScenarios.compare'), active: comparing },
  ];

  return (
    <div className="space-y-10">
      <div role="group" aria-label={t('pages.investmentScenarios.views')} className="flex gap-2">
        {views.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={item.active}
            onClick={() => setView(item.key)}
            className={cn(
              'min-h-10 rounded-full px-[1.125rem] text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              item.active ? 'bg-foreground/[0.14]' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      {comparing ? <CompareStrategies data={data} /> : <AddHoldingScenario data={data} />}
    </div>
  );
}
