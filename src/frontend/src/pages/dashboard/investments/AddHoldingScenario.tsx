import { useMemo } from 'react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Field } from '@/components/ui/field';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUser } from '@/contexts/user-context';
import type { IndexKey, InvestmentsData } from '@/lib/api/types';
import { medianLumpSum } from '@/lib/investments/forecast';
import { INDEX_KEYS, REGIONS, mixVolatility, portfolioCrash, regionShares, weightsOf, type Region } from '@/lib/investments/indexes';
import { roundAmount, roundEstimate, roundUpTo } from '@/lib/investments/scale';
import { cn } from '@/lib/utils';
import { HoldingPicker, type PickedHolding } from './HoldingPicker';
import { SliderRow } from './SliderRow';
import { useIndexHistory } from './use-index-history';
import { useSavedSettings } from './use-saved-settings';
import { useScenarioFormat } from './use-scenario-format';

interface SavedHolding {
  name: string;
  ticker: string;
  movesLike: IndexKey;
  currency: string;
  value: number;
}

const REGION_COLOURS: Record<Region, string> = {
  us: 'bg-primary',
  europe: 'bg-foreground/80',
  pacific: 'bg-foreground/50',
  emerging: 'bg-chart-blue',
  other: 'bg-foreground/20',
};

const DASH = '–';

/** The portfolio now and with one more holding, side by side. */
export function AddHoldingScenario({ data }: { data: InvestmentsData }) {
  const { t } = useUser();
  const { money, moneyChange, amount, symbol, percent, points } = useScenarioFormat(data.currency);
  const { data: history, isLoading, error, refetch, isFetching } = useIndexHistory(data.currency);
  const [saved, save] = useSavedSettings<SavedHolding>('what-if');

  const movesLike = INDEX_KEYS.includes(saved.movesLike as IndexKey) ? saved.movesLike! : 'emerging';
  const name = saved.name ?? t('pages.investmentScenarios.exampleName', { name: t('pages.investmentScenarios.index_emerging') });
  const ticker = saved.name === undefined ? 'VFEM' : saved.ticker ?? '';
  const step = roundAmount(5000, data.currency);
  const added = saved.currency === data.currency && typeof saved.value === 'number' && saved.value >= 0
    ? saved.value : roundAmount(50_000, data.currency);
  const maximum = roundUpTo(Math.max(roundAmount(200_000, data.currency), data.total_value / 2, added), step);

  const outcomes = useMemo(() => {
    const before = weightsOf(data.holdings);
    const after = { ...before, [movesLike]: (before[movesLike] ?? 0) + added };
    return [before, after].map((weights, index) => {
      const value = data.total_value + index * added;
      const crash = history && portfolioCrash(weights, history.crashes.find((item) => item.key === '2008')!);
      const volatility = history ? mixVolatility(history, weights) : null;
      return {
        value: Math.round(value),
        // Rounded as shown, so that the change is the difference of the two numbers beside it.
        volatility: volatility === null ? null : Math.round(volatility * 1000) / 10,
        lost: value === 0 ? 0 : crash ? Math.round(crash.fall * value) : null,
        middle: value === 0 ? 0 : volatility === null ? null : roundEstimate(medianLumpSum(value, 10, volatility)),
        regions: regionShares(weights),
      };
    });
  }, [data.holdings, data.total_value, movesLike, added, history]);
  const [now, then] = outcomes;

  // The region the holding moves the most is the one worth its own row.
  const mainRegion = REGIONS.reduce((best, region) =>
    then.regions[region] - now.regions[region] > then.regions[best] - now.regions[best] ? region : best);
  const share = (value: number) => Math.round(value * 1000) / 10;
  const change = (before: number | null, after: number | null, format: (value: number) => string) =>
    before === null || after === null ? DASH : format(after - before);
  const optional = (value: number | null, format: (value: number) => string) => (value === null ? DASH : format(value));
  const asPercent = (value: number) => percent(value / 100, 1);

  const rows = [
    {
      key: 'value', label: t('pages.investmentScenarios.portfolioValue'), unit: symbol, sensitive: true,
      now: amount(now.value), then: amount(then.value), change: moneyChange(then.value - now.value),
    },
    {
      key: 'volatility', label: t('pages.investmentScenarios.volatility'), unit: t('pages.investmentScenarios.volatilityUnit'),
      now: optional(now.volatility, asPercent), then: optional(then.volatility, asPercent),
      change: change(now.volatility, then.volatility, points),
    },
    {
      key: 'crash', label: t('pages.investmentScenarios.crashSize'),
      unit: t('pages.investmentScenarios.crashLost', { currency: symbol }), sensitive: true,
      now: optional(now.lost, amount), then: optional(then.lost, amount), change: change(now.lost, then.lost, moneyChange),
    },
    {
      key: 'middle', label: t('pages.investmentScenarios.middleIn10'),
      unit: t('pages.investmentScenarios.noDeposits', { currency: symbol }), sensitive: true,
      now: optional(now.middle, amount), then: optional(then.middle, amount), change: change(now.middle, then.middle, moneyChange),
    },
    {
      key: 'region', label: t(`pages.investmentScenarios.region_${mainRegion}`), unit: t('pages.investmentScenarios.shareOfPortfolio'),
      now: asPercent(share(now.regions[mainRegion])), then: asPercent(share(then.regions[mainRegion])),
      change: points(share(then.regions[mainRegion]) - share(now.regions[mainRegion])),
    },
  ];

  const pick = (holding: PickedHolding) =>
    save({ name: holding.name, ticker: holding.ticker, movesLike: holding.movesLike ?? movesLike });
  const withLabel = t('pages.investmentScenarios.withHolding', { name: ticker || name });
  const mixes = [
    { key: 'now', label: t('pages.investmentScenarios.now'), regions: now.regions },
    { key: 'then', label: withLabel, regions: then.regions },
  ];

  return (
    <div className="space-y-10">
      <div className="grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
        <div className="flex flex-col gap-6">
          <Field htmlFor="whatif-holding" label={t('pages.investmentScenarios.holding')}>
            <HoldingPicker id="whatif-holding" text={ticker ? `${name}, ${ticker}` : name} holdings={data.holdings} onPick={pick} />
          </Field>
          <SliderRow
            label={t('pages.investmentScenarios.value')}
            text={money(added)}
            value={added}
            min={0}
            max={maximum}
            step={step}
            onChange={(value) => save({ value, currency: data.currency })}
            sensitive
          />
          <Field htmlFor="whatif-index" label={t('pages.investmentScenarios.movesLike')}>
            <Select value={movesLike} onValueChange={(value) => save({ name, ticker, movesLike: value as IndexKey })}>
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
          <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">{t('pages.investmentScenarios.nothingSaved')}</p>
        </div>

        {isLoading ? (
          <Skeleton className="h-80 w-full" />
        ) : error ? (
          <QueryErrorState
            title={t('pages.investmentScenarios.historyFailed')}
            error={error}
            fallback={t('pages.investmentScenarios.historyFailedHint')}
            onRetry={() => refetch()}
            retrying={isFetching}
          />
        ) : (
          <Table aria-label={t('pages.investmentScenarios.tableAria')} className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[34%]"><span className="sr-only">{t('pages.investmentScenarios.holding')}</span></TableHead>
                <TableHead className="px-1.5 sm:px-3">{t('pages.investmentScenarios.now')}</TableHead>
                <TableHead className="truncate px-1.5 sm:px-3">{withLabel}</TableHead>
                <TableHead className="text-right">{t('pages.investmentScenarios.change')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key} className="last:!border-b">
                  <TableCell className="pr-1.5">
                    <div className="text-[0.9375rem]">{row.label}</div>
                    <div className="text-[0.8125rem] text-muted-foreground">{row.unit}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap px-1.5 text-sm sm:px-3 sm:text-[1.0625rem]">
                    <SensitiveValue disabled={!row.sensitive}>{row.now}</SensitiveValue>
                  </TableCell>
                  <TableCell className="whitespace-nowrap px-1.5 text-sm sm:px-3 sm:text-[1.0625rem]">
                    <SensitiveValue disabled={!row.sensitive}>{row.then}</SensitiveValue>
                  </TableCell>
                  <TableCell className="pl-1.5 text-right text-[0.8125rem] text-muted-foreground sm:text-sm">
                    <SensitiveValue disabled={!row.sensitive}>{row.change}</SensitiveValue>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <section>
        <h2 className="text-lg font-medium">{t('pages.investmentScenarios.whereMoney')}</h2>
        <div className="mt-4 grid grid-cols-[4.5rem_1fr] items-center gap-x-4 gap-y-3.5 text-sm sm:grid-cols-[5.625rem_1fr]">
          {mixes.map((mix) => (
            <div key={mix.key} className="contents">
              <span className="truncate text-muted-foreground" title={mix.label}>{mix.label}</span>
              <div
                role="img"
                aria-label={REGIONS.filter((region) => mix.regions[region] > 0)
                  .map((region) => `${t(`pages.investmentScenarios.region_${region}`)} ${percent(mix.regions[region], 1)}`).join(', ')}
                className="flex h-3.5 gap-0.5 overflow-hidden rounded-full"
              >
                {REGIONS.filter((region) => mix.regions[region] > 0).map((region) => (
                  <span key={region} className={cn('h-full', REGION_COLOURS[region])} style={{ flexGrow: mix.regions[region], flexBasis: 0 }} />
                ))}
              </div>
            </div>
          ))}
        </div>
        <ul className="mt-4 flex flex-wrap gap-x-7 gap-y-2 text-sm sm:pl-[6.625rem]">
          {REGIONS.filter((region) => then.regions[region] > 0 || now.regions[region] > 0).map((region) => (
            <li key={region} className="inline-flex items-center gap-2">
              <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', REGION_COLOURS[region])} />
              {t(`pages.investmentScenarios.region_${region}`)}
              <span className="tabular-nums text-muted-foreground">{percent(then.regions[region], 1)}</span>
            </li>
          ))}
        </ul>
      </section>

      {history && history.months.length > 0 && (
        <p className="max-w-[47.5rem] text-[0.8125rem] leading-relaxed text-muted-foreground">
          {t('pages.investmentScenarios.whatIfNote', { currency: data.currency, year: history.months[0].slice(0, 4) })}
        </p>
      )}
    </div>
  );
}
