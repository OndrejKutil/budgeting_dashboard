import type { ReactNode } from 'react';
import { ChartLegend } from '@/components/data/ChartLegend';
import { MetricGrid, type Metric } from '@/components/data/MetricGrid';
import { ValueLineChart } from '@/components/data/ValueLineChart';
import { useUser } from '@/contexts/user-context';
import type { InvestmentPerformance, InvestmentsData } from '@/lib/api/types';
import { GainSplit } from './GainSplit';
import { HistoryChart } from './HistoryChart';
import { InterestAndFees } from './InterestAndFees';
import { SectionHeading } from './SectionHeading';
import { SharpeNote } from './SharpeNote';
import { INDEX_LABEL_KEY, isYear, spanLabel } from './helpers';
import { useChartHeight } from './use-chart-height';
import { useInvestmentFormat } from './use-investment-format';
import type { InvestmentView } from './use-investment-view';
import type { PerformanceQuery, PerformanceSettings } from './use-investments';

interface PerformanceTabProps {
  data: InvestmentsData;
  performance: PerformanceQuery;
  view: InvestmentView;
  settings: PerformanceSettings;
}

export function PerformanceTab({ data, performance, view, settings }: PerformanceTabProps) {
  const { t, formatNumber, formatDate } = useUser();
  const format = useInvestmentFormat(data.currency);
  const history = performance.data;
  const loading = !history && !performance.error;
  const { connected } = data.t212;
  const index = t(INDEX_LABEL_KEY[settings.benchmark]);
  const rounded = (rate: number | null | undefined) => (rate == null || Math.abs(rate) < 0.0005 ? 0 : rate);

  let volatilityNote: ReactNode = t('pages.investments.volatilityHint');
  if (history && history.volatility === null) {
    volatilityNote = connected ? t('pages.investments.notEnoughData') : t('pages.investments.volatilityNeedsPrices');
  } else if (history && !history.risk_reliable) {
    volatilityNote = t('pages.investments.volatilityEarly', { count: formatNumber(history.risk_samples) });
  }

  const metrics: Metric[] = [
    {
      key: 'return',
      label: t('pages.investments.yourReturn'),
      value: rounded(history?.twr),
      parts: format.rateParts(history?.twr ?? null),
      signed: true,
      loading,
      sub:
        history?.twr_annualized != null
          ? t('pages.investments.perYear', { percent: format.signedPercent(history.twr_annualized) })
          : undefined,
      note: history && history.twr === null ? t('pages.investments.notEnoughData') : t('pages.investments.twrHint'),
    },
    {
      key: 'index',
      label: t('pages.investments.indexName', { name: index }),
      value: rounded(history?.benchmark_return),
      // The sign is part of the figure: `signed` would draw it green, and only the user's return is.
      parts: format.rateParts(history?.benchmark_return ?? null, true),
      loading,
      note:
        history && history.benchmark_return === null
          ? t(history.series.length > 1 ? 'pages.investments.noIndexPrices' : 'pages.investments.notEnoughData')
          : t(view.span === '1y' || isYear(view.span) ? 'pages.investments.sameYear' : 'pages.investments.samePeriod'),
    },
    {
      key: 'fall',
      label: t('pages.investments.biggestFall'),
      value: rounded(history?.max_drawdown),
      parts: format.rateParts(history?.max_drawdown ?? null),
      loading,
      note: t('pages.investments.fromAPeak'),
    },
    {
      key: 'volatility',
      label: t('pages.investments.upsAndDowns'),
      value: history?.volatility ?? 0,
      parts: format.rateParts(history?.volatility ?? null),
      loading,
      note: (
        <>
          {volatilityNote}
          {history && history.volatility !== null && (
            <>
              {' · '}
              <SharpeNote history={history} settings={settings} />
            </>
          )}
        </>
      ),
    },
  ];

  const clipped = history?.tracking_since && history.start_date && history.start_date <= history.tracking_since;

  return (
    <div className="space-y-10">
      <MetricGrid
        metrics={view.marketData ? metrics : metrics.filter((metric) => metric.key !== 'index')}
        size="lg"
        className={view.marketData ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2 lg:grid-cols-3'}
        formatAmount={format.money}
      />

      <section aria-labelledby="invest-return">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <SectionHeading id="invest-return" line={false}>
            {t(view.marketData ? 'pages.investments.returnAgainstIndex' : 'pages.investments.yourReturn')}
          </SectionHeading>
          {history && history.series.length > 1 && (
            <ChartLegend
              items={[
                { label: t('pages.investments.you') },
                ...(history.benchmark_return !== null ? [{ label: index, dashed: true }] : []),
              ]}
            />
          )}
        </div>
        <div className="mt-4">
          <HistoryChart query={performance}>
            {history && <ReturnChart history={history} index={index} period={spanLabel(view.span, t)} compared={view.marketData} />}
          </HistoryChart>
        </div>
        {clipped && history.series.length > 1 && (
          <p className="mt-3 text-[0.8125rem] text-muted-foreground">
            {t('pages.investments.trackingSince', { date: formatDate(history.tracking_since) })}
          </p>
        )}
      </section>

      {history && (
        <div className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,19fr)_minmax(0,24fr)]">
          <GainSplit split={history.gain_split} currency={data.currency} />
          {connected && <InterestAndFees months={history.income} currency={data.currency} />}
        </div>
      )}
    </div>
  );
}

function ReturnChart({ history, index, period, compared }: { history: InvestmentPerformance; index: string; period: string; compared: boolean }) {
  const { t, locale } = useUser();
  const format = useInvestmentFormat(history.currency);
  const { series } = history;
  // 100 on the first day of the period, drawn as the return since then.
  const sinceStart = (value: number) => value / 100 - 1;

  return (
    <ValueLineChart
      dates={series.map((point) => point.date)}
      values={series.map((point) => sinceStart(point.twr_index))}
      comparison={series.map((point) => (point.benchmark_index === null ? null : sinceStart(point.benchmark_index)))}
      comparisonName={index}
      locale={locale}
      height={useChartHeight()}
      formatAxis={format.axisPercent}
      formatValue={format.signedPercent}
      name={t('pages.investments.you')}
      ariaLabel={compared ? t('pages.investments.performanceAria', { index, period }) : `${t('pages.investments.yourReturn')}, ${period}`}
      ignorePrivacy
    />
  );
}
