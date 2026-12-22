import { Link } from 'react-router-dom';
import { ChartLegend } from '@/components/data/ChartLegend';
import { FigureParts } from '@/components/data/FigureParts';
import { MetricGrid, type Metric } from '@/components/data/MetricGrid';
import { ValueLineChart } from '@/components/data/ValueLineChart';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import type { InvestmentPerformance, InvestmentsData } from '@/lib/api/types';
import { HistoryChart } from './HistoryChart';
import { HoldingRows } from './HoldingRows';
import { HoldingShares } from './HoldingShares';
import { SectionHeading } from './SectionHeading';
import { WorthALook } from './WorthALook';
import { spanLabel, toneOf } from './helpers';
import { useChartHeight } from './use-chart-height';
import { useInvestmentFormat } from './use-investment-format';
import type { InvestmentView } from './use-investment-view';
import type { PerformanceQuery } from './use-investments';
import { pluralKey } from '@/lib/i18n/plural';

const PHONE_ROWS = 4;

interface OverviewTabProps {
  data: InvestmentsData;
  performance: PerformanceQuery;
  view: InvestmentView;
}

export function OverviewTab({ data, performance, view }: OverviewTabProps) {
  const { t, locale, formatNumber } = useUser();
  const format = useInvestmentFormat(data.currency);
  const history = performance.data;
  const loading = !history && !performance.error;

  const count = data.holdings.length;
  const holdings = t(pluralKey(locale, count, 'pages.investments.holdings'), { count: formatNumber(count) });
  const hasCash = Math.abs(data.cash) >= 0.5;
  const { gain, note: gainNote } = useGain(data, history);
  const perYear = history?.xirr_all_time ?? null;

  const metrics: Metric[] = [
    {
      key: 'value',
      label: t('pages.investments.portfolioValue'),
      value: data.total_value,
      parts: format.moneyParts(data.total_value),
      note: hasCash ? (
        <SensitiveValue>{t('pages.investments.plusCash', { holdings, amount: format.money(data.cash) })}</SensitiveValue>
      ) : (
        holdings
      ),
    },
    {
      key: 'gain',
      label: t('pages.investments.totalGain'),
      value: Math.abs(gain) < 0.5 ? 0 : gain,
      parts: format.moneyParts(gain),
      signed: true,
      loading,
      note: <SensitiveValue>{gainNote}</SensitiveValue>,
    },
    {
      key: 'perYear',
      label: t('pages.investments.returnPerYear'),
      value: perYear ?? 0,
      parts: format.rateParts(perYear),
      signed: true,
      loading,
      note: loading || perYear !== null ? t('pages.investments.xirrHint') : t('pages.investments.notEnoughData'),
    },
  ];

  const more = count - PHONE_ROWS;

  return (
    <div className="space-y-6 sm:space-y-10">
      <section className="sm:hidden" aria-label={t('pages.investments.portfolioValue')}>
        <p className="text-[0.875rem] text-muted-foreground">{t('pages.investments.portfolioValue')}</p>
        <p className="whitespace-nowrap text-[2.875rem] font-light leading-[1.15] tracking-[-0.04em] tabular-nums">
          <SensitiveValue>
            <FigureParts parts={format.moneyParts(data.total_value)} currencyScale="0.48em" />
          </SensitiveValue>
        </p>
        {!loading && (
          <p className="text-[0.875rem] text-muted-foreground">
            <span className={toneOf(gain)}>
              <SensitiveValue>{format.signedMoney(gain)}</SensitiveValue>
            </span>
            {perYear !== null && `, ${t('pages.investments.aYear', { percent: format.signedPercent(perYear) })}`}
          </p>
        )}
        {hasCash && (
          <p className="text-[0.875rem] text-muted-foreground">
            <SensitiveValue>{t('pages.investments.plusCash', { holdings, amount: format.money(data.cash) })}</SensitiveValue>
          </p>
        )}
      </section>
      <MetricGrid metrics={metrics} size="lg" className="hidden sm:grid sm:grid-cols-3" formatAmount={format.money} />

      <section aria-labelledby="invest-value">
        <div className="sr-only sm:not-sr-only sm:flex sm:items-baseline sm:justify-between sm:gap-6">
          <SectionHeading id="invest-value" line={false}>
            {t('pages.investments.valueOverTime')}
          </SectionHeading>
          {history && history.series.length > 1 && (
            <ChartLegend
              items={[
                { label: t('pages.investments.value') },
                ...(paidIn(history) ? [{ label: t('pages.investments.paidIn'), dashed: true }] : []),
              ]}
            />
          )}
        </div>
        <div className="sm:mt-4">
          <HistoryChart query={performance}>{history && <ValueChart history={history} view={view} />}</HistoryChart>
        </div>
      </section>

      <section className="sm:hidden" aria-labelledby="invest-phone-holdings">
        <SectionHeading id="invest-phone-holdings" note={formatNumber(count)}>
          {t('pages.investments.tabHoldings')}
        </SectionHeading>
        <HoldingRows data={data} limit={PHONE_ROWS} />
        {more > 0 && (
          <Link to={view.linkTo('holdings')} className="block py-3 text-[0.875rem] text-muted-foreground hover:text-foreground">
            {t('pages.investments.andMore', { count: formatNumber(more) })}
          </Link>
        )}
      </section>

      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,17fr)_minmax(0,23fr)]">
        <section className="hidden sm:block" aria-labelledby="invest-shares">
          <SectionHeading id="invest-shares" note={formatNumber(count)}>
            {t('pages.investments.whatYouHold')}
          </SectionHeading>
          <HoldingShares data={data} view={view} />
        </section>
        <WorthALook data={data} view={view} />
      </div>
    </div>
  );
}

/** Money paid in up to each day; null until all deposits have been read from Trading 212. */
const paidIn = (history: InvestmentPerformance) =>
  history.series.every((point) => point.net_deposits !== null)
    ? history.series.map((point) => point.net_deposits as number)
    : undefined;

/** The gain on everything ever paid in; until that is known, on what is held now. */
function useGain(data: InvestmentsData, history: InvestmentPerformance | undefined) {
  const { t } = useUser();
  const format = useInvestmentFormat(data.currency);

  if (!history || history.total_gain === null || history.net_deposits === null) {
    return {
      gain: data.total_value - data.total_cost,
      note: t('pages.investments.gainOnHeld', { amount: format.money(data.total_cost) }),
    };
  }
  const amount = format.money(history.net_deposits);
  return {
    gain: history.total_gain,
    note:
      history.net_deposits > 0
        ? t('pages.investments.gainOnPaidIn', { amount, percent: format.signedPercent(history.total_gain / history.net_deposits) })
        : t('pages.investments.gainOnPaidInAmount', { amount }),
  };
}

function ValueChart({ history, view }: { history: InvestmentPerformance; view: InvestmentView }) {
  const { t, locale } = useUser();
  const { isPrivacyMode } = usePrivacyMode();
  const format = useInvestmentFormat(history.currency);
  const { series } = history;
  const period = spanLabel(view.span, t);
  const cash = series.map((point) => (point.cash !== null && Math.abs(point.cash) >= 0.5 ? point.cash : null));

  return (
    <ValueLineChart
      dates={series.map((point) => point.date)}
      values={series.map((point) => point.value)}
      locale={locale}
      height={useChartHeight()}
      formatAxis={format.axisMoney}
      formatValue={format.money}
      name={t('pages.investments.value')}
      ariaLabel={
        isPrivacyMode
          ? t('pages.investments.chartAria', { period })
          : t('pages.investments.chartAriaDetail', { period, amount: format.money(series[series.length - 1].value) })
      }
      baseline={paidIn(history)}
      baselineName={t('pages.investments.paidIn')}
      gainName={t('pages.investments.gain')}
      formatGain={(gain, base) =>
        base > 0 ? `${format.signedMoney(gain)} (${format.signedPercent(gain / base)})` : format.signedMoney(gain)
      }
      extraRows={cash.some((value) => value !== null) ? [{ name: t('pages.investments.cash'), values: cash }] : []}
    />
  );
}
