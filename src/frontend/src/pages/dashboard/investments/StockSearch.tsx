import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useUser } from '@/contexts/user-context';
import { useDebounce } from '@/hooks/use-debounce';
import { investmentScenariosApi } from '@/lib/api/endpoints';
import type { InvestmentHolding, StockMatch } from '@/lib/api/types';

interface StockSearchProps {
  holdings: InvestmentHolding[];
  onPick: (stock: StockMatch) => void;
}

/** The "Add stock or ETF" button and its search over every listing there are prices for. */
export function StockSearch({ holdings, onPick }: StockSearchProps) {
  const { t } = useUser();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const typed = query.trim().slice(0, 40);
  const searched = useDebounce(typed, 300);
  const { data: matches = [], isFetching, isError } = useQuery({
    queryKey: ['stock-search', searched],
    queryFn: () => investmentScenariosApi.searchStocks(searched),
    enabled: open && searched.length > 0,
    staleTime: 60 * 60 * 1000,
  });
  const waiting = typed !== searched || isFetching;

  const pick = (stock: StockMatch) => {
    onPick(stock);
    setOpen(false);
    setQuery('');
  };
  const note = (text: string) => <p className="px-3 py-3 text-sm text-muted-foreground">{text}</p>;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-11 px-[1.125rem]">
          <Plus aria-hidden="true" />
          {t('pages.investmentScenarios.addStock')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[20rem] max-w-[calc(100vw-2rem)] p-1">
        <Command shouldFilter={false}>
          <CommandInput placeholder={t('pages.investmentScenarios.searchStock')} value={query} onValueChange={setQuery} />
          <CommandList>
            {typed && waiting && note(t('pages.investmentScenarios.searching'))}
            {typed && !waiting && isError && note(t('pages.investmentScenarios.searchFailed'))}
            {typed && !waiting && !isError && matches.length === 0 && note(t('pages.investmentScenarios.noMatches'))}
            {typed && !waiting && matches.length > 0 && (
              <CommandGroup heading={t('pages.investmentScenarios.results')}>
                {matches.map((stock) => (
                  <CommandItem key={stock.symbol} value={stock.symbol} onSelect={() => pick(stock)}>
                    <span className="min-w-0 flex-1 truncate">{stock.name}</span>
                    <span className="ml-3 shrink-0 text-muted-foreground">{stock.symbol} · {stock.exchange}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {!typed && holdings.length > 0 && (
              <CommandGroup heading={t('pages.investmentScenarios.yourHoldings')}>
                {/* A holding has no listing of its own here, so picking one searches for it. */}
                {holdings.slice(0, 8).map((holding) => (
                  <CommandItem key={holding.key} value={holding.key} onSelect={() => setQuery(holding.ticker)}>
                    <span className="min-w-0 flex-1 truncate">{holding.name}</span>
                    <span className="ml-3 shrink-0 text-muted-foreground">{holding.ticker}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
