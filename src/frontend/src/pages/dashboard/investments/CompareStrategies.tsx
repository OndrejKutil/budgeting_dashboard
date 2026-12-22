import { useState } from 'react';
import { Calendar, Plus } from 'lucide-react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUser } from '@/contexts/user-context';
import type { IndexHistory, InvestmentsData } from '@/lib/api/types';
import { backtest, commonMonths, indexesWithPrices, type Strategy } from '@/lib/investments/backtest';
import { INDEX_KEYS } from '@/lib/investments/indexes';
import { chartTop, roundAmount } from '@/lib/investments/scale';
import { cn } from '@/lib/utils';
import { ScenarioChart } from './ScenarioChart';
import { StrategyDialog } from './StrategyDialog';
import { useForecastSettings } from './use-forecast-settings';
import { useIndexHistory } from './use-index-history';
import { useSavedSettings } from './use-saved-settings';
import { useScenarioFormat } from './use-scenario-format';

interface SavedComparison {
  strategies: Strategy[];
  /** Years. A missing end means until today. */
  from: number;
  to: number;
}

const DEFAULT_STRATEGIES: Strategy[] = [
  { id: 'monthly', schedule: 'monthly', mix: { all_world: 100 } },
  { id: 'start', schedule: 'start', mix: { all_world: 100 } },
  { id: 'sp500', schedule: 'monthly', mix: { sp500: 100 } },
];

/** One colour per strategy, which also limits how many fit in one chart. */
const COLOURS = [
  { stroke: 'stroke-primary', sample: 'border-primary' },
  { stroke: 'stroke-chart-blue', sample: 'border-chart-blue' },
  { stroke: 'stroke-success', sample: 'border-success' },
  { stroke: 'stroke-chart-fun', sample: 'border-chart-fun' },
  { stroke: 'stroke-foreground', sample: 'border-foreground' },
];

const isStrategy = (value: unknown): value is Strategy => {
  const strategy = value as Strategy | null;
  return !!strategy?.mix && ['monthly', 'start'].includes(strategy.schedule)
    && Math.abs(INDEX_KEYS.reduce((sum, key) => sum + (Number(strategy.mix[key]) || 0), 0) - 100) < 0.001;
};

export function CompareStrategies({ data }: { data: InvestmentsData }) {
  const { t } = useUser();
  const { data: history, isLoading, error, refetch, isFetching } = useIndexHistory(data.currency);
  const settings = useForecastSettings(data.currency, data.total_value);

  if (isLoading || settings.isLoading) return <Skeleton className="h-[30rem] w-full" />;
  if (error || !history) {
    return (
      <QueryErrorState
        title={t('pages.investmentScenarios.historyFailed')}
        error={error}
        fallback={t('pages.investmentScenarios.historyFailedHint')}
        onRetry={() => refetch()}
        retrying={isFetching}
      />
    );
  }
  const range = commonMonths(history, indexesWithPrices(history));
  // Shorter than a year there is nothing to compare.
  if (!range || range.last - range.first < 12) {
    return <p className="text-sm text-muted-foreground">{t('pages.investmentScenarios.noHistory')}</p>;
  }
  return (
    <Comparison
      history={history}
      first={range.first}
      newest={range.last}
      currency={data.currency}
      deposit={settings.deposit || roundAmount(5000, data.currency)}
    />
  );
}

interface ComparisonProps {
  history: IndexHistory;
  /** First and last month all indexes have a price in. */
  first: number;
  newest: number;
  currency: string;
  /** What the monthly strategies pay in; the others invest the same total. */
  deposit: number;
}

function Comparison({ history, first, newest, currency, deposit }: ComparisonProps) {
  const { t } = useUser();
  const { plural, money, percent, percentChange, axis } = useScenarioFormat(currency);
  const [saved, save] = useSavedSettings<SavedComparison>('strategies');
  const [editing, setEditing] = useState<{ strategy: Strategy; isNew: boolean } | null>(null);

  const stored = Array.isArray(saved.strategies) ? saved.strategies.filter(isStrategy).slice(0, COLOURS.length) : [];
  const strategies = stored.length > 0 ? stored : DEFAULT_STRATEGIES;

  // Whole years, counted back from today or from the December of the last year.
  const thisYear = Number(history.months[newest].slice(0, 4));
  const endOf = (year: number) => (year >= thisYear ? newest : history.months.indexOf(`${year}-12`));
  const yearsBefore = (year: number) => Math.floor((endOf(year) - first) / 12);
  const ends = Array.from({ length: thisYear - Number(history.months[first].slice(0, 4)) + 1 }, (_, i) => thisYear - i)
    .filter((year) => yearsBefore(year) >= 1);
  const to = saved.to && ends.includes(saved.to) ? saved.to : thisYear;
  const starts = Array.from({ length: yearsBefore(to) }, (_, i) => to - 1 - i);
  const from = saved.from && starts.includes(saved.from) ? saved.from : Math.max(to - 10, starts[starts.length - 1]);
  const years = to - from;
  const end = endOf(to);
  const start = end - years * 12;
  const total = deposit * years * 12;

  const results = strategies.map((strategy) => ({
    strategy,
    result: backtest(history, strategy, { from: start, to: end, total }),
  }));
  const shown = results.flatMap(({ result }, index) => (result ? [{ index, values: result.values }] : []));
  const paid = Array.from({ length: years * 12 + 1 }, (_, month) => deposit * month);

  const strategyName = (strategy: Strategy) => strategy.schedule === 'monthly'
    ? t('pages.investmentScenarios.everyMonth', { amount: money(deposit) })
    : t('pages.investmentScenarios.atStart', { amount: money(total) });
  const mixName = (strategy: Strategy) => {
    const parts = INDEX_KEYS.filter((key) => (strategy.mix[key] ?? 0) > 0);
    if (parts.length === 1) return t(`pages.investmentScenarios.index_${parts[0]}`);
    return parts.map((key) => `${percent(strategy.mix[key]! / 100, strategy.mix[key]! % 1 ? 1 : 0)} ${t(`pages.investmentScenarios.index_${key}`)}`).join(', ');
  };

  const rows = results.map(({ strategy, result }, index) => ({
    strategy,
    name: strategyName(strategy),
    mix: mixName(strategy),
    colour: COLOURS[index].sample,
    worth: result ? money(result.values[result.values.length - 1]) : '–',
    yearly: result?.yearlyReturn == null ? '–' : percentChange(result.yearlyReturn, 1),
    fall: result ? percentChange(-result.worstFall) : '–',
  }));
  const worthLabel = t(to === thisYear ? 'pages.investmentScenarios.worthToday' : 'pages.investmentScenarios.worthThen');

  // Up to six labels, counted back from the last year.
  const labelStep = Math.ceil(years / 5);
  const labelYears = Array.from({ length: Math.floor(years / labelStep) + 1 }, (_, i) => to - i * labelStep).reverse();
  // The first year as well, unless it would touch the next label.
  if ((labelYears[0] - from) / years > 0.1) labelYears.unshift(from);
  const xLabels = labelYears.map((year) => ({ text: String(year), at: (year - from) / years }));

  const saveStrategy = (strategy: Strategy) => {
    save({
      strategies: strategies.some((item) => item.id === strategy.id)
        ? strategies.map((item) => (item.id === strategy.id ? strategy : item))
        : [...strategies, strategy],
    });
    setEditing(null);
  };
  const removeStrategy = (id: string) => {
    save({ strategies: strategies.filter((item) => item.id !== id) });
    setEditing(null);
  };

  const yearSelect = (id: string, label: string, value: number, options: number[], onChange: (year: number) => void) => (
    <Field htmlFor={id} label={label}>
      <Select value={String(value)} onValueChange={(year) => onChange(Number(year))}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map((year) => <SelectItem key={year} value={String(year)}>{year}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
  );
  const editButton = (row: (typeof rows)[number]) => (
    <button
      type="button"
      aria-label={`${t('pages.investmentScenarios.edit')}: ${row.name}, ${row.mix}`}
      onClick={() => setEditing({ strategy: row.strategy, isNew: false })}
      className="min-h-11 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {t('pages.investmentScenarios.edit')}
    </button>
  );
  const nameCell = (row: (typeof rows)[number]) => (
    <div className="flex min-w-0 items-center gap-3.5">
      <span aria-hidden="true" className={cn('w-[1.125rem] shrink-0 border-t-[3px]', row.colour)} />
      <div className="min-w-0">
        <div className="text-[0.9375rem]"><SensitiveValue>{row.name}</SensitiveValue></div>
        <div className="text-[0.8125rem] text-muted-foreground">{row.mix}</div>
      </div>
    </div>
  );

  return (
    <div className="space-y-10">
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-medium">{t('pages.investmentScenarios.compareTitle')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <SensitiveValue>{plural('compareIntro', years, { amount: money(total) })}</SensitiveValue>
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="h-11 px-[1.125rem]">
                  <Calendar aria-hidden="true" />
                  {t('pages.investmentScenarios.period', { from, to })}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="grid grid-cols-2 gap-5">
                {yearSelect('compare-from', t('pages.investmentScenarios.from'), from, starts, (year) => save({ from: year }))}
                {yearSelect('compare-to', t('pages.investmentScenarios.to'), to, ends,
                  (year) => save({ from, to: year === thisYear ? undefined : year }))}
              </PopoverContent>
            </Popover>
            {strategies.length < COLOURS.length && (
              <Button
                variant="outline"
                className="h-11 px-[1.125rem]"
                onClick={() => setEditing({
                  strategy: { id: `own-${Date.now()}`, schedule: 'monthly', mix: { all_world: 100 } }, isNew: true,
                })}
              >
                <Plus aria-hidden="true" />
                {t('pages.investmentScenarios.addStrategy')}
              </Button>
            )}
          </div>
        </div>
        <ScenarioChart
          ariaLabel={t('pages.investmentScenarios.compareAria')}
          className="h-[13.75rem] lg:h-[17.5rem]"
          top={chartTop(Math.max(total, ...shown.flatMap((line) => line.values)))}
          x={paid.map((_, month) => month / (years * 12))}
          lines={[
            { key: 'paid', values: paid, className: 'stroke-muted-foreground', dashed: true, thin: true },
            ...shown.map((line) => ({ key: strategies[line.index].id, values: line.values, className: COLOURS[line.index].stroke })),
          ]}
          xLabels={xLabels}
          formatAxis={axis}
        />
      </section>

      <ul className="md:hidden">
        {rows.map((row) => (
          <li key={row.strategy.id} className="border-b border-border py-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              {nameCell(row)}
              {editButton(row)}
            </div>
            <dl className="mt-1 grid grid-cols-[1fr_auto] gap-y-1 pl-8 tabular-nums">
              <dt className="text-muted-foreground">{worthLabel}</dt>
              <dd className="text-right"><SensitiveValue>{row.worth}</SensitiveValue></dd>
              <dt className="text-muted-foreground">{t('pages.investmentScenarios.aYear')}</dt>
              <dd className="text-right">{row.yearly}</dd>
              <dt className="text-muted-foreground">{t('pages.investmentScenarios.worstFall')}</dt>
              <dd className="text-right">{row.fall}</dd>
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <Table aria-label={t('pages.investmentScenarios.compareTableAria')}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[42%]">{t('pages.investmentScenarios.strategy')}</TableHead>
              <TableHead className="w-[19%]">{worthLabel}</TableHead>
              <TableHead className="w-[13%]">{t('pages.investmentScenarios.aYear')}</TableHead>
              <TableHead className="w-[13%]">{t('pages.investmentScenarios.worstFall')}</TableHead>
              <TableHead><span className="sr-only">{t('pages.investmentScenarios.edit')}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.strategy.id} className="last:!border-b">
                <TableCell>{nameCell(row)}</TableCell>
                <TableCell><SensitiveValue>{row.worth}</SensitiveValue></TableCell>
                <TableCell>{row.yearly}</TableCell>
                <TableCell>{row.fall}</TableCell>
                <TableCell className="text-right">{editButton(row)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <p className="max-w-[47.5rem] text-[0.8125rem] leading-relaxed text-muted-foreground">
        {t('pages.investmentScenarios.compareNote', { currency })}
      </p>

      {editing && (
        <StrategyDialog
          key={editing.strategy.id}
          strategy={editing.strategy}
          isNew={editing.isNew}
          available={indexesWithPrices(history)}
          onSave={saveStrategy}
          onRemove={editing.isNew || strategies.length === 1 ? undefined : () => removeStrategy(editing.strategy.id)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
