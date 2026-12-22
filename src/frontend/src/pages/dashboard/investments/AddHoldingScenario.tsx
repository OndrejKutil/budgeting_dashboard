import { useMemo } from 'react';
import { Treemap } from '@/components/data/Treemap';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Field } from '@/components/ui/field';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import type { IndexKey, InvestmentsData } from '@/lib/api/types';
import { medianLumpSum } from '@/lib/investments/forecast';
import { INDEX_KEYS, REGIONS, mixVolatility, portfolioCrash, regionShares, weightsOf, type Region } from '@/lib/investments/indexes';
import { roundAmount, roundEstimate, roundUpTo } from '@/lib/investments/scale';
import { HoldingPicker, type PickedHolding } from './HoldingPicker';
import { SliderRow } from './SliderRow';
import { useIndexHistory } from './use-index-history';
import { useSavedSettings } from './use-saved-settings';
import { useScenarioFormat } from './use-scenario-format';

interface SavedHolding {
  name: string;
  ticker: string;
  movesLike: IndexKey;
  /** A name typed in, so only the person knows which index it moves like. */
  typed: boolean;
  currency: string;
  value: number;
}

const REGION_COLOURS: Record<Region, string> = {
  us: 'bg-primary text-primary-foreground',
  europe: 'bg-foreground/80 text-background',
  pacific: 'bg-foreground/60 text-background',
  emerging: 'bg-chart-blue text-primary-foreground',
  other: 'bg-foreground/20 text-foreground',
};

const DASH = '–';

/** The portfolio now and with one more holding: its value, a likely future, a crash, and its regions. */
export function AddHoldingScenario({ data }: { data: InvestmentsData }) {
  const { t } = useUser();
  const { money, amount, symbol, percent } = useScenarioFormat(data.currency);
  const { data: history, isLoading, error, refetch, isFetching } = useIndexHistory(data.currency);
  const [saved, save] = useSavedSettings<SavedHolding>('what-if');

  const movesLike = INDEX_KEYS.includes(saved.movesLike as IndexKey) ? saved.movesLike! : 'emerging';
  const name = saved.name ?? t('pages.investmentScenarios.exampleName', { name: t('pages.investmentScenarios.index_emerging') });
  const ticker = saved.name === undefined ? 'VFEM' : saved.ticker ?? '';
  const step = roundAmount(5000, data.currency);
  const added = saved.currency === data.currency && typeof saved.value === 'number' && saved.value >= 0
    ? saved.value : roundAmount(50_000, data.currency);
  const maximum = roundUpTo(Math.max(roundAmount(200_000, data.currency), data.total_value / 2, added), step);

  const { figures: [now, then], regions } = useMemo(() => {
    const before = weightsOf(data.holdings);
    const after = { ...before, [movesLike]: (before[movesLike] ?? 0) + added };
    const figures = [before, after].map((weights, index) => {
      const value = data.total_value + index * added;
      const fall = history && portfolioCrash(weights, history.crashes.find((item) => item.key === '2008')!);
      const volatility = history ? mixVolatility(history, weights) : null;
      return {
        value: Math.round(value),
        lost: value === 0 ? 0 : typeof fall === 'number' ? Math.round(fall * value) : null,
        middle: value === 0 ? 0 : volatility === null ? null : roundEstimate(medianLumpSum(value, 10, volatility)),
      };
    });
    return { figures, regions: regionShares(after) };
  }, [data.holdings, data.total_value, movesLike, added, history]);

  const rows = [
    { key: 'value', label: t('pages.investmentScenarios.worthToday'), now: now.value, then: then.value },
    { key: 'middle', label: t('pages.investmentScenarios.middleIn10'), now: now.middle, then: then.middle },
    { key: 'crash', label: t('pages.investmentScenarios.crashSize'), now: now.lost, then: then.lost },
  ];
  const shown = (value: number | null) => (value === null ? DASH : amount(value));

  const pick = (holding: PickedHolding) =>
    save({ name: holding.name, ticker: holding.ticker, movesLike: holding.movesLike ?? movesLike, typed: holding.movesLike === null });

  return (
    <div className="space-y-10">
      <div className="grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.05fr)] lg:gap-x-[4.5rem]">
        <div className="flex flex-col gap-6">
          <Field htmlFor="whatif-holding" label={t('pages.investmentScenarios.holding')}>
            <HoldingPicker id="whatif-holding" text={ticker ? `${name}, ${ticker}` : name} holdings={data.holdings} onPick={pick} />
          </Field>
          <SliderRow
            label={t('pages.investmentScenarios.add')}
            text={money(added)}
            value={added}
            min={0}
            max={maximum}
            step={step}
            onChange={(value) => save({ value, currency: data.currency })}
            sensitive
          />
          {saved.typed && (
            <Field htmlFor="whatif-index" label={t('pages.investmentScenarios.movesLike')}>
              <Select value={movesLike} onValueChange={(value) => save({ movesLike: value as IndexKey })}>
                <SelectTrigger id="whatif-index">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INDEX_KEYS.map((key) => (
                    <SelectItem key={key} value={key}>
                      {t('pages.investmentScenarios.indexName', { name: t(`pages.investmentScenarios.index_${key}`) })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </div>

        {isLoading ? (
          <Skeleton className="h-72 w-full" />
        ) : error ? (
          <QueryErrorState
            title={t('pages.investmentScenarios.historyFailed')}
            error={error}
            fallback={t('pages.investmentScenarios.historyFailedHint')}
            onRetry={() => refetch()}
            retrying={isFetching}
          />
        ) : (
          <dl className="-mt-2">
            {rows.map((row) => (
              <div key={row.key} className="border-b border-border py-4">
                <dt className="text-sm text-muted-foreground">{row.label}</dt>
                <dd className="mt-0.5 font-light tracking-[-0.03em]">
                  <SensitiveValue className="flex flex-wrap items-baseline gap-x-4">
                    <span className="sr-only">{t('pages.investmentScenarios.now')}</span>
                    <span className="text-lg text-muted-foreground sm:text-2xl">{shown(row.now)}</span>
                    <span aria-hidden="true" className="text-lg text-muted-foreground">→</span>
                    <span className="sr-only">{t('pages.investmentScenarios.withHolding', { name: ticker || name })}</span>
                    <span className="text-[1.75rem] leading-tight sm:text-[2.125rem]">
                      {shown(row.then)} <span className="text-[0.5em] tracking-normal text-muted-foreground">{symbol}</span>
                    </span>
                  </SensitiveValue>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <Treemap
        ariaLabel={t('pages.investmentScenarios.whereMoney')}
        items={REGIONS.filter((region) => regions[region] > 0).map((region) => ({
          key: region,
          label: t(`pages.investmentScenarios.region_${region}`),
          value: regions[region],
          text: percent(regions[region], 1),
          className: REGION_COLOURS[region],
        }))}
      />
    </div>
  );
}
