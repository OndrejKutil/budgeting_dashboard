import { useMemo } from 'react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData } from '@/lib/api/types';
import { EXPECTED_RETURN, MAX_YEARS, RUNS, VOLATILITY, forecast } from '@/lib/investments/forecast';
import { chartTop, roundEstimate } from '@/lib/investments/scale';
import { cn } from '@/lib/utils';
import { CrashTest } from './CrashTest';
import { ScenarioChart } from './ScenarioChart';
import { SliderRow } from './SliderRow';
import { useForecastSettings } from './use-forecast-settings';
import { useScenarioFormat } from './use-scenario-format';

export function ForecastTab({ data }: { data: InvestmentsData }) {
  const { t, formatNumber } = useUser();
  const { plural, money, amount, symbol, percent, axis } = useScenarioFormat(data.currency);
  const settings = useForecastSettings(data.currency, data.total_value);
  const { deposit, years, target } = settings;
  const result = useMemo(
    () => forecast({ value: data.total_value, deposit, years, target }),
    [data.total_value, deposit, years, target],
  );

  const series = (index: number) => result.percentiles.map((row) => row[index]);
  const [p10, p25, p50, p75, p90] = [0, 1, 2, 3, 4].map(series);
  const last = result.months.length - 1;
  const thisYear = new Date().getFullYear();
  const middleYear = Math.round(years / 2);
  const chance = Math.round(result.chance * 100);

  const legend = [
    { key: 'middle', label: t('pages.investmentScenarios.middleResult'), sample: 'w-[1.125rem] border-t-2 border-primary' },
    { key: 'half', label: t('pages.investmentScenarios.halfOfRuns'), sample: 'h-2.5 w-[1.125rem] rounded-[2px] bg-primary/40', wide: true },
    { key: 'most', label: t('pages.investmentScenarios.mostRuns'), sample: 'h-2.5 w-[1.125rem] rounded-[2px] bg-primary/20' },
    { key: 'paid', label: t('pages.investmentScenarios.paidIn'), sample: 'w-[1.125rem] border-t-2 border-dashed border-muted-foreground', wide: true },
    { key: 'target', label: t('pages.investmentScenarios.target'), sample: 'w-[1.125rem] border-t-2 border-success' },
  ];
  const outcomes = [
    { key: 'bad', label: t('pages.investmentScenarios.badLuck'), value: p10[last] },
    { key: 'middle', label: t('pages.investmentScenarios.middle'), value: p50[last] },
    { key: 'good', label: t('pages.investmentScenarios.goodLuck'), value: p90[last] },
    { key: 'paid', label: t('pages.investmentScenarios.paidIn'), value: result.paid[last] },
  ];
  const assumptions = [
    { key: 'return', label: t('pages.investmentScenarios.expectedReturn'), value: EXPECTED_RETURN },
    { key: 'volatility', label: t('pages.investmentScenarios.volatility'), value: VOLATILITY },
  ];

  if (settings.isLoading) {
    return (
      <div className="grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.35fr)]">
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* On a phone: chance, chart, sliders, results. On a desktop the chart and the results stand beside the rest. */}
      <div className="grid gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.35fr)] lg:grid-rows-[auto_1fr]">
        <div className="order-1 lg:order-none">
          <div className="text-sm text-muted-foreground">{t('pages.investmentScenarios.chance')}</div>
          <div
            className={cn(
              'text-6xl font-light leading-[1.1] tracking-[-0.05em] tabular-nums lg:text-7xl lg:leading-[1.1]',
              chance >= 60 ? 'text-success' : chance >= 30 ? 'text-primary' : 'text-destructive',
            )}
          >
            {percent(chance / 100)}
          </div>
          <p className="text-sm text-muted-foreground">
            <SensitiveValue>{t('pages.investmentScenarios.chanceHint', { amount: money(target), year: thisYear + years })}</SensitiveValue>
          </p>
        </div>

        <div className="contents lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
          <ul className="order-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[0.8125rem] text-muted-foreground lg:order-none">
            {legend.map((item) => (
              <li key={item.key} className={cn('items-center gap-2', item.wide ? 'hidden sm:inline-flex' : 'inline-flex')}>
                <span aria-hidden="true" className={cn('inline-block', item.sample)} />
                {item.label}
              </li>
            ))}
          </ul>
          <div className="order-2 min-w-0 lg:order-none">
            <ScenarioChart
              ariaLabel={t('pages.investmentScenarios.chartAria')}
              className="h-[12.5rem] lg:h-[18.75rem]"
              top={chartTop(Math.max(p90[last], target, result.paid[last]) * 1.05)}
              x={result.months.map((month) => month / (years * 12))}
              bands={[
                { key: 'most', low: p10, high: p90, className: 'fill-[hsl(var(--primary)/0.13)]' },
                { key: 'half', low: p25, high: p75, className: 'fill-[hsl(var(--primary)/0.24)]' },
              ]}
              lines={[
                { key: 'paid', values: result.paid, className: 'stroke-muted-foreground', dashed: true, thin: true },
                { key: 'middle', values: p50, className: 'stroke-primary' },
                { key: 'target', values: p50.map(() => target), className: 'stroke-success', thin: true },
              ]}
              xLabels={[
                { text: String(thisYear), at: 0 },
                ...(years > 1 ? [{ text: String(thisYear + middleYear), at: middleYear / years }] : []),
                { text: String(thisYear + years), at: 1 },
              ].filter((label, index, all) => all.findIndex((other) => other.text === label.text) === index)}
              formatAxis={axis}
            />
          </div>
          <dl className="order-5 grid grid-cols-2 gap-x-10 gap-y-4 sm:flex sm:flex-wrap sm:pl-14 lg:order-none">
            {outcomes.map((item) => (
              <div key={item.key}>
                <dt className="text-[0.8125rem] text-muted-foreground">{item.label}</dt>
                <dd className="whitespace-nowrap text-2xl font-light tracking-[-0.02em]">
                  <SensitiveValue>
                    {amount(roundEstimate(item.value))} <span className="text-[0.9375rem] text-muted-foreground">{symbol}</span>
                  </SensitiveValue>
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="order-4 flex flex-col gap-5 lg:order-none">
          <SliderRow
            label={t('pages.investmentScenarios.deposit')}
            text={money(deposit)}
            value={deposit}
            min={0}
            max={settings.depositMax}
            step={settings.depositStep}
            onChange={settings.setDeposit}
            sensitive
          />
          <SliderRow
            label={t('pages.investmentScenarios.years')}
            text={plural('yearCount', years)}
            value={years}
            min={1}
            max={MAX_YEARS}
            step={1}
            onChange={settings.setYears}
          />
          <SliderRow
            label={t('pages.investmentScenarios.target')}
            text={money(target)}
            value={target}
            min={0}
            max={settings.targetMax}
            step={settings.targetStep}
            onChange={settings.setTarget}
            sensitive
          />
          <dl className="border-t border-border pt-2.5 text-sm">
            {assumptions.map((item) => (
              <div key={item.key} className="flex min-h-11 items-center justify-between gap-4 border-b border-border">
                <dt className="text-muted-foreground">{item.label}</dt>
                <dd>{t('pages.investmentScenarios.perYear', { percent: percent(item.value) })}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      {data.total_value > 0 && <CrashTest data={data} />}

      <p className="max-w-[47.5rem] text-[0.8125rem] leading-relaxed text-muted-foreground">
        {t('pages.investmentScenarios.forecastNote', { runs: formatNumber(RUNS) })}
      </p>
    </div>
  );
}
