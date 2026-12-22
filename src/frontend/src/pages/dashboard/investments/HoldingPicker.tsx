import { useState } from 'react';
import { Search } from 'lucide-react';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { fieldLine } from '@/components/ui/field-line';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useUser } from '@/contexts/user-context';
import type { IndexKey, InvestmentHolding } from '@/lib/api/types';
import { INDEX_KEYS } from '@/lib/investments/indexes';
import { cn } from '@/lib/utils';

export interface PickedHolding {
  name: string;
  /** Empty for a typed-in name. */
  ticker: string;
  /** Null keeps the index that is already chosen. */
  movesLike: IndexKey | null;
}

/** One well-known European fund per index, as examples to try. */
const EXAMPLE_TICKERS: Record<IndexKey, string> = {
  all_world: 'VWCE', world: 'EUNL', sp500: 'VUAA', europe: 'VEUR', emerging: 'VFEM', pacific: 'VAPX',
};

interface HoldingPickerProps {
  id: string;
  /** What is shown when closed. */
  text: string;
  holdings: InvestmentHolding[];
  onPick: (holding: PickedHolding) => void;
}

/** Search among the person's holdings and a few examples, or type any other name. */
export function HoldingPicker({ id, text, holdings, onPick }: HoldingPickerProps) {
  const { t } = useUser();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const typed = query.trim().slice(0, 60);

  const pick = (holding: PickedHolding) => {
    onPick(holding);
    setOpen(false);
    setQuery('');
  };

  const item = (key: string, holding: PickedHolding) => (
    <CommandItem key={key} value={`${key} ${holding.name} ${holding.ticker}`} onSelect={() => pick(holding)}>
      <span className="min-w-0 flex-1 truncate">{holding.name}</span>
      <span className="ml-3 text-muted-foreground">{holding.ticker}</span>
    </CommandItem>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          aria-haspopup="listbox"
          className={cn('flex h-[2.625rem] w-full items-center justify-between gap-2 text-left text-[0.9375rem]', fieldLine)}
        >
          <span className="truncate">{text}</span>
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[max(var(--radix-popover-trigger-width),18rem)] p-1">
        <Command>
          <CommandInput
            placeholder={t('pages.investmentScenarios.searchHolding')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {holdings.length > 0 && (
              <CommandGroup heading={t('pages.investmentScenarios.yourHoldings')}>
                {holdings.map((holding) => item(holding.key, {
                  name: holding.name,
                  ticker: holding.ticker === holding.name ? '' : holding.ticker,
                  movesLike: holding.moves_like,
                }))}
              </CommandGroup>
            )}
            <CommandGroup heading={t('pages.investmentScenarios.examples')}>
              {INDEX_KEYS.map((index) => item(`example-${index}`, exampleHolding(index, t)))}
            </CommandGroup>
            {typed && (
              <CommandGroup forceMount>
                <CommandItem forceMount value={`typed ${typed}`} onSelect={() => pick({ name: typed, ticker: '', movesLike: null })}>
                  {t('pages.investmentScenarios.useName', { name: typed })}
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function exampleHolding(index: IndexKey, t: ReturnType<typeof useUser>['t']): PickedHolding {
  return {
    name: t('pages.investmentScenarios.exampleName', { name: t(`pages.investmentScenarios.index_${index}`) }),
    ticker: EXAMPLE_TICKERS[index],
    movesLike: index,
  };
}
