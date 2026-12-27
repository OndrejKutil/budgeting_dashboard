import { useState } from 'react';
import { X } from 'lucide-react';
import { Treemap } from '@/components/data/Treemap';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Input } from '@/components/ui/input';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import { useDebounce } from '@/hooks/use-debounce';
import type { InvestmentsData, ModelData, ModelOutcome, StockMatch } from '@/lib/api/types';
import { pluralForm } from '@/lib/i18n/plural';
import { chartTop, roundAmount } from '@/lib/investments/scale';
import { cn } from '@/lib/utils';
import { ScenarioChart } from './ScenarioChart';
import { StockSearch } from './StockSearch';
import { useModel } from './use-model';
import { useSavedSettings } from './use-saved-settings';
import { useScenarioFormat } from './use-scenario-format';

interface IdeaStock {
  symbol: string;
  name: string;
  exchange: string;
  amount: number;
}

interface SavedModel {
  stocks: IdeaStock[];
  /** Currency the amounts were typed in; in another one they start over. */
  currency: string;
  years: number;
  monthly: boolean;
  /** Savings interest as a fraction; missing takes the default. */
  rate: number;
}

const YEARS = [1, 3, 5, 10];
const MAX_STOCKS = 15;

const isStock = (value: unknown): value is IdeaStock => {
  const stock = value as IdeaStock | null;
  return !!stock && typeof stock.symbol === 'string' && typeof stock.name === 'string'
    && Number.isFinite(stock.amount) && stock.amount >= 0;
};

const toNumber = (text: string) => Number(text.replace(/\s/g, '').replace(',', '.'));

/** A number typed freely; only a valid one is passed on. */
function NumberField({ value, max, label, className, onChange }: {
  value: number; max: number; label: string; className?: string; onChange: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Input
      aria-label={label}
      inputMode="decimal"
      value={text ?? String(value)}
      onChange={(event) => {
        setText(event.target.value);
        const number = toNumber(event.target.value);
        if (Number.isFinite(number) && number >= 0 && number <= max) onChange(number);
      }}
      onBlur={() => setText(null)}
      className={cn('text-right tabular-nums', className)}
    />
  );
}

function Choice<T extends string | number | boolean>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; text: string }[]; onChange: (value: T) => void;
}) {
  return (
    <div>
      <div className="text-[0.8125rem] text-muted-foreground">{label}</div>
      <div role="group" aria-label={label} className="mt-1.5 flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={cn(
              'min-h-10 rounded-full px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              option.value === value ? 'bg-foreground/[0.14]' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A basket of real stocks: what it would be worth had it been bought years ago, and against what. */
export function ModelingTab({ data, savingsRate }: { data: InvestmentsData; savingsRate: number | null }) {
  const { t, locale } = useUser();
  const { money, symbol, percent } = useScenarioFormat(data.currency);
  const [saved, save] = useSavedSettings<SavedModel>('modeling');

  const fresh = roundAmount(10_000, data.currency);
  const stocks = (Array.isArray(saved.stocks) ? saved.stocks.filter(isStock).slice(0, MAX_STOCKS) : [])
    .map((stock) => (saved.currency === data.currency ? stock : { ...stock, amount: fresh }));
  const years = saved.years && YEARS.includes(saved.years) ? saved.years : 5;
  const monthly = saved.monthly === true;
  const rate = typeof saved.rate === 'number' && saved.rate >= 0 && saved.rate <= 0.3 ? saved.rate : savingsRate;

  const items = stocks.filter((stock) => stock.amount > 0).map(({ symbol: ticker, amount }) => ({ symbol: ticker, amount }));
  // Typing an amount shouldn't ask the server at every key.
  const settled = useDebounce(JSON.stringify({ items, years, monthly, currency: data.currency, savings_rate: rate }), 500);
  const model = useModel(JSON.parse(settled));

  const saveStocks = (next: IdeaStock[]) => save({ stocks: next, currency: data.currency });
  const add = ({ symbol: ticker, name, exchange }: StockMatch) => {
    if (stocks.some((stock) => stock.symbol === ticker) || stocks.length >= MAX_STOCKS) return;
    saveStocks([...stocks, { symbol: ticker, name, exchange, amount: fresh }]);
  };
  const total = stocks.reduce((sum, stock) => sum + stock.amount, 0);

  const builder = (
    <section className="space-y-5">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-medium">{t('pages.investmentScenarios.yourIdea')}</h2>
          {total > 0 && <span className="text-[0.8125rem] text-muted-foreground"><SensitiveValue>{money(total)}</SensitiveValue></span>}
        </div>
        <ul className="mt-1">
          {stocks.map((stock) => (
            <li key={stock.symbol} className="flex items-center gap-2.5 border-b border-border py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[0.9375rem]">{stock.name}</div>
                <div className="truncate text-xs text-muted-foreground">{stock.symbol} · {stock.exchange}</div>
              </div>
              <NumberField
                label={t('pages.investmentScenarios.amountIn', { name: stock.name })}
                value={stock.amount}
                max={1_000_000_000}
                onChange={(amount) => saveStocks(stocks.map((item) => (item.symbol === stock.symbol ? { ...item, amount } : item)))}
                className="w-24"
              />
              <span className="text-[0.8125rem] text-muted-foreground">{symbol}</span>
              <button
                type="button"
                aria-label={t('pages.investmentScenarios.removeStock', { name: stock.name })}
                onClick={() => saveStocks(stocks.filter((item) => item.symbol !== stock.symbol))}
                className="flex h-10 w-7 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>
      {stocks.length < MAX_STOCKS && <StockSearch holdings={data.holdings} onPick={add} />}
      <Choice
        label={t('pages.investmentScenarios.buy')}
        value={monthly}
        options={[
          { value: false, text: t('pages.investmentScenarios.allAtOnce') },
          { value: true, text: t('pages.investmentScenarios.monthly') },
        ]}
        onChange={(value) => save({ monthly: value })}
      />
      <Choice
        label={t('pages.investmentScenarios.starting')}
        value={years}
        options={YEARS.map((count) => ({
          value: count, text: t(`pages.investmentScenarios.yearsAgo${pluralForm(locale, count)}`, { count }),
        }))}
        onChange={(value) => save({ years: value })}
      />
    </section>
  );

  const result = () => {
    if (items.length === 0) {
      return <p className="py-10 text-[0.9375rem] text-muted-foreground">{t('pages.investmentScenarios.emptyIdea')}</p>;
    }
    if (model.error) {
      return (
        <QueryErrorState
          title={t('pages.investmentScenarios.modelFailed')}
          error={model.error}
          fallback={t('pages.investmentScenarios.modelFailedHint')}
          onRetry={() => model.refetch()}
          retrying={model.isFetching}
        />
      );
    }
    if (!model.data) return <Skeleton className="h-[30rem] w-full" />;
    return (
      <Result
        model={model.data}
        rate={rate ?? model.data.savings_rate}
        onRate={(value) => save({ rate: value })}
        stale={model.isPlaceholderData}
      />
    );
  };

  // Holdings and the idea side by side, as shares of the new total.
  const after = data.total_value + total;
  const tiles = [
    ...data.holdings.filter((holding) => holding.value > 0).map((holding) => ({
      key: holding.key, label: holding.ticker, value: holding.value,
      text: percent(holding.value / after, 1), className: 'bg-foreground/20 text-foreground',
    })),
    ...stocks.filter((stock) => stock.amount > 0).map((stock) => ({
      key: `new:${stock.symbol}`, label: t('pages.investmentScenarios.added', { name: stock.symbol }), value: stock.amount,
      text: percent(stock.amount / after, 1), className: 'bg-primary text-primary-foreground',
    })),
  ];

  return (
    <div className="space-y-12">
      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
        {builder}
        <div className="min-w-0">{result()}</div>
      </div>
      {items.length > 0 && (
        <section>
          <h2 className="text-lg font-medium">
            {t('pages.investmentScenarios.portfolioWithIt')}
            <span className="ml-2.5 text-[0.8125rem] font-normal text-muted-foreground">
              {t('pages.investmentScenarios.newHighlighted')}
            </span>
          </h2>
          <div className="mt-3">
            <Treemap ariaLabel={t('pages.investmentScenarios.portfolioWithIt')} items={tiles} />
          </div>
        </section>
      )}
    </div>
  );
}

interface ResultProps {
  model: ModelData;
  rate: number;
  onRate: (rate: number) => void;
  stale: boolean;
}

function Result({ model, rate, onRate, stale }: ResultProps) {
  const { t, formatDate } = useUser();
  const { money, percentChange, axis } = useScenarioFormat(model.currency);

  const month = (value: string) => formatDate(`${value}-01T12:00:00`, { month: 'short', year: 'numeric' });
  const steps = model.months.length - 1;
  const last = (outcome: ModelOutcome) => outcome.values[outcome.values.length - 1];
  const choices = [
    { key: 'idea', label: t('pages.investmentScenarios.lineIdea'), outcome: model.idea, stroke: 'stroke-primary', sample: 'border-primary' },
    { key: 'portfolio', label: t('pages.investmentScenarios.linePortfolio'), outcome: model.portfolio, stroke: 'stroke-chart-blue', sample: 'border-chart-blue' },
    { key: 'all_world', label: t('pages.investmentScenarios.lineAllWorld'), outcome: model.all_world, stroke: 'stroke-muted-foreground', sample: 'border-muted-foreground' },
    { key: 'savings', label: t('pages.investmentScenarios.lineSavings'), outcome: model.savings, stroke: 'stroke-success', sample: 'border-success' },
  ].flatMap((choice) => (choice.outcome ? [{ ...choice, outcome: choice.outcome }] : []));
  // Monthly buys stop at the month before the last.
  const paid = model.months.map((_, i) =>
    model.monthly ? model.idea.paid * Math.min(1, (i + 1) / steps) : model.idea.paid);

  const januaries = model.months.flatMap((value, i) => (value.endsWith('-01') ? [{ text: value.slice(0, 4), at: i / steps }] : []));
  const every = Math.ceil(januaries.length / 5) || 1;
  const xLabels = januaries.length > 1
    ? januaries.filter((_, i) => i % every === 0)
    : [{ text: month(model.months[0]), at: 0 }, { text: month(model.months[steps]), at: 1 }];
  const limiting = model.stocks.find((stock) => stock.symbol === model.limited_by);

  return (
    <div className={cn('space-y-6 transition-opacity', stale && 'opacity-60')} aria-busy={stale}>
      <div>
        <div className="text-[0.8125rem] text-muted-foreground">{t('pages.investmentScenarios.wouldBeWorth')}</div>
        <div className="text-[2.75rem] font-light leading-tight tracking-[-0.03em]">
          <SensitiveValue>{money(last(model.idea))}</SensitiveValue>
        </div>
        <div className="text-[0.8125rem] text-muted-foreground">
          <SensitiveValue>
            {t('pages.investmentScenarios.paidSince', { amount: money(model.idea.paid), month: month(model.months[0]) })}
          </SensitiveValue>
        </div>
        {limiting && (
          <p className="mt-1 text-[0.8125rem] text-warning">
            {t('pages.investmentScenarios.startsLater', { month: month(model.months[0]), name: limiting.name })}
          </p>
        )}
      </div>
      <ScenarioChart
        ariaLabel={t('pages.investmentScenarios.compareAria')}
        className="h-[13.75rem] lg:h-[17.5rem]"
        top={chartTop(Math.max(model.idea.paid, ...choices.flatMap((choice) => choice.outcome.values)))}
        x={model.months.map((_, i) => i / steps)}
        lines={[
          { key: 'paid', values: paid, className: 'stroke-foreground/30', dashed: true, thin: true },
          // The idea is drawn last, on top.
          ...[...choices].reverse().map((choice) => ({
            key: choice.key, values: choice.outcome.values, className: choice.stroke, dashed: choice.key === 'all_world',
          })),
        ]}
        xLabels={xLabels}
        formatAxis={axis}
      />
      <table className="w-full text-sm tabular-nums" aria-label={t('pages.investmentScenarios.compareTableAria')}>
        <thead className="text-[0.8125rem] text-muted-foreground">
          <tr className="border-b border-border">
            <th className="pb-2 text-left font-normal">{t('pages.investmentScenarios.choice')}</th>
            <th className="pb-2 text-right font-normal">{t('pages.investmentScenarios.worthToday')}</th>
            <th className="pb-2 pl-3 text-right font-normal">{t('pages.investmentScenarios.aYear')}</th>
            <th className="pb-2 pl-3 text-right font-normal">{t('pages.investmentScenarios.worstFall')}</th>
          </tr>
        </thead>
        <tbody>
          {choices.map((choice) => (
            <tr key={choice.key} className="border-b border-border">
              <th scope="row" className="py-3 text-left font-normal">
                <span className="flex items-center gap-2.5">
                  <span aria-hidden="true" className={cn('w-4 shrink-0 border-t-[3px]', choice.sample)} />
                  {choice.label}
                </span>
              </th>
              <td className="whitespace-nowrap py-3 text-right"><SensitiveValue>{money(last(choice.outcome))}</SensitiveValue></td>
              <td className="py-3 pl-3 text-right">
                {choice.outcome.yearly_return === null ? '–' : percentChange(choice.outcome.yearly_return, 1)}
              </td>
              <td className="py-3 pl-3 text-right">{percentChange(choice.outcome.worst_fall >= 0.005 ? -choice.outcome.worst_fall : 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-3 text-[0.8125rem] text-muted-foreground">
        <span>{t('pages.investmentScenarios.interest')}</span>
        <NumberField
          label={t('pages.investmentScenarios.interest')}
          value={Math.round(rate * 10_000) / 100}
          max={30}
          onChange={(value) => onRate(value / 100)}
          className="w-20"
        />
      </div>
      <div className="space-y-1 text-[0.8125rem] leading-relaxed text-muted-foreground">
        {model.portfolio && model.left_out.length > 0 && (
          <p>{t('pages.investmentScenarios.leftOut', { names: model.left_out.join(', ') })}</p>
        )}
        <p>{t('pages.investmentScenarios.modelNote', { currency: model.currency })}</p>
      </div>
    </div>
  );
}
