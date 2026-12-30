import { useMemo } from 'react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData } from '@/lib/api/types';
import { EXPECTED_RETURN, MAX_YEARS, PERCENTILES, RUNS, VOLATILITY, forecast } from '@/lib/investments/forecast';
import { chartTop } from '@/lib/investments/scale';
import { cn } from '@/lib/utils';
import { CrashTest } from './CrashTest';
import { InfoPopover } from './InfoPopover';
import { ScenarioChart } from './ScenarioChart';
import { SliderRow } from './SliderRow';
import { useForecastSettings } from './use-forecast-settings';
import { useScenarioFormat } from './use-scenario-format';

export function ForecastTab({ data, marketData }: { data: InvestmentsData; marketData: boolean }) {
  const { t } = useUser();
  const { plural, money, percent, axis } = useScenarioFormat(data.currency);
  const settings = useForecastSettings(data.currency, data.total_value);
  const { deposit, years, target } = settings;
  const result = useMemo(
    () => forecast({ value: data.total_value, deposit, years, target }),
    [data.total_value, deposit, years, target],
  );

  const series = PERCENTILES.map((_, index) => result.percentiles.map((row) => row[index]));
  const middle = (series.length - 1) / 2;
  const [p10, p50, p90] = [series[0], series[middle], series[series.length - 1]];
  // One see-through band inside another, so the likelier results come out darker.
  const bands = series.slice(0, middle).map((low, index) => ({
    key: String(PERCENTILES[index]),
    low,
    high: series[series.length - 1 - index],
    className: 'fill-[hsl(var(--primary)/0.13)]',
  }));
  const last = result.months.length - 1;
  const thisYear = new Date().getFullYear();
  const chance = Math.round(result.chance * 100);

  if (settings.isLoading) {
    return (
      <div className="grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.35fr)]">
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-12">
      {/* On a phone: chance, chart, sliders. On a desktop the chart stands beside the rest. */}
      <div className="grid gap-x-14 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.8fr)] lg:grid-rows-[auto_1fr] lg:gap-y-9">
        <div>
          <div
            className={cn(
              'text-6xl font-light leading-[1.05] tracking-[-0.05em] tabular-nums lg:text-[4.75rem] lg:leading-[1.05]',
              chance >= 60 ? 'text-success' : chance >= 30 ? 'text-primary' : 'text-destructive',
            )}
          >
            {percent(chance / 100)}
          </div>
          <p className="mt-1 text-[0.9375rem] text-muted-foreground">
            <SensitiveValue>{t('pages.investmentScenarios.chance', { amount: money(target), year: thisYear + years })}</SensitiveValue>
          </p>
        </div>

        <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <ScenarioChart
            ariaLabel={t('pages.investmentScenarios.chartAria')}
            className="h-[13.75rem] lg:h-[22.5rem]"
            top={chartTop(Math.max(p90[last], target) * 1.05)}
            x={result.months.map((month) => month / (years * 12))}
            bands={bands}
            lines={[
              { key: 'middle', values: p50, className: 'stroke-primary' },
              { key: 'target', values: p50.map(() => target), className: 'stroke-success', dashed: true, thin: true },
            ]}
            mark={{ label: t('pages.investmentScenarios.target'), value: target, className: 'text-success' }}
            ends={[
              { key: 'good', label: t('pages.investmentScenarios.goodLuck'), value: p90[last], text: axis(p90[last]) },
              { key: 'middle', label: t('pages.investmentScenarios.middle'), value: p50[last], text: axis(p50[last]), className: 'text-primary' },
              { key: 'bad', label: t('pages.investmentScenarios.badLuck'), value: p10[last], text: axis(p10[last]) },
            ]}
            xLabels={[{ text: String(thisYear), at: 0 }, { text: String(thisYear + years), at: 1 }]}
            formatAxis={axis}
          />
        </div>

        <div className="flex flex-col gap-4 lg:gap-5">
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
        </div>
      </div>

      {marketData && data.total_value > 0 && <CrashTest data={data} />}
    </div>
  );
}

/** What the forecast and the crash test count with. */
export function ForecastAssumptions({ currency }: { currency: string }) {
  const { t, formatNumber } = useUser();
  const { percent } = useScenarioFormat(currency);
  const rows = [
    { label: t('pages.investmentScenarios.expectedReturn'), value: EXPECTED_RETURN },
    { label: t('pages.investmentScenarios.volatility'), value: VOLATILITY },
  ];
  return (
    <InfoPopover label={t('pages.investmentScenarios.assumptions')}>
      <dl className="mb-3">
        {rows.map((row) => (
          <div key={row.label} className="flex min-h-10 items-center justify-between gap-4 border-b border-border">
            <dt>{row.label}</dt>
            <dd className="text-foreground">{t('pages.investmentScenarios.perYear', { percent: percent(row.value) })}</dd>
          </div>
        ))}
      </dl>
      <p>{t('pages.investmentScenarios.forecastNote', { runs: formatNumber(RUNS) })}</p>
      <p className="mt-2.5">{t('pages.investmentScenarios.crashNote')}</p>
    </InfoPopover>
  );
}
