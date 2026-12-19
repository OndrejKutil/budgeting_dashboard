import { useState, type KeyboardEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, LineChart as LineChartIcon, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Field } from '@/components/ui/field';
import { fieldAria } from '@/hooks/use-form-errors';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { MetricGrid, type Metric } from '@/components/data/MetricGrid';
import { ValueLineChart } from '@/components/data/ValueLineChart';
import { cn } from '@/lib/utils';
import {
  SUPPORTED_CURRENCIES,
  formatMoney,
  formatMoneyCompact,
  formatMoneyForeign,
  formatMoneyParts,
  formatMoneyWhole,
} from '@/lib/currency';
import { notify } from '@/lib/notify';
import { getErrorMessage } from '@/lib/api/client';
import { trading212Api } from '@/lib/api/endpoints';
import type { T212HistorySpan, T212Position } from '@/lib/api/types';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useUrlState } from '@/hooks/use-url-state';
import { useUser } from '@/contexts/user-context';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';

// Matches the feature_key registered in the migration -- not "trading212".
const FEATURE_KEY = 't212_integration';

const SPANS: T212HistorySpan[] = ['7d', '1m', '3m', 'ytd', '1y', 'all'];

// "Last synced" needs time-of-day, not just the date -- a sync runs every 30 minutes, so the
// date alone is ambiguous within the same day.
const SYNCED_AT_FORMAT: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
};

type SortKey = 'market_value' | 'unrealised_pnl' | 'weight_pct' | 'contribution_pct';

const TABS = ['overview', 'performance', 'holdings', 'income'] as const;
type Tab = (typeof TABS)[number];

// Mirrors BENCHMARKS in the backend's market_data.py; the backend's own name is the fallback.
const DEFAULT_BENCHMARK = 'all_world';
const BENCHMARK_LABEL_KEYS: Record<string, string> = {
  all_world: 'pages.trading212.benchmarkAllWorld',
  world: 'pages.trading212.benchmarkWorld',
  sp500: 'pages.trading212.benchmarkSp500',
  europe: 'pages.trading212.benchmarkEurope',
  emerging: 'pages.trading212.benchmarkEmerging',
  pacific: 'pages.trading212.benchmarkPacific',
};

// The backend accepts −5 % to 50 %.
const RISK_FREE_MIN = -0.05;
const RISK_FREE_MAX = 0.5;

// A calendar year ("2025") is a span too; the backend checks it has data.
const isSpan = (value: string): value is T212HistorySpan => (SPANS as string[]).includes(value) || /^\d{4}$/.test(value);
// Tabs whose numbers depend on the period; Holdings is always now and Income always all time.
const PERIOD_TABS: readonly string[] = ['overview', 'performance'];
const isTab = (value: string): value is Tab => (TABS as readonly string[]).includes(value);

export default function Trading212Page() {
  const { t, locale, formatDate, formatNumber, currency: userCurrency, profile, updateProfile } = useUser();
  const { isPrivacyMode } = usePrivacyMode();
  const { enabled, isLoading: flagLoading } = useFeatureFlag(FEATURE_KEY);
  const queryClient = useQueryClient();

  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [spanParam, setSpan] = useUrlState<string>('span', '3m');
  const span: T212HistorySpan = isSpan(spanParam) ? spanParam : '3m';
  const [tabParam, setTab] = useUrlState<string>('tab', 'overview');
  const tab: Tab = isTab(tabParam) ? tabParam : 'overview';
  // View-only currency: kept in the URL, never written to the profile.
  const [currencyParam, setViewCurrency] = useUrlState<string>('currency', '');
  const viewCurrency = (SUPPORTED_CURRENCIES as readonly string[]).includes(currencyParam) ? currencyParam : userCurrency;

  // Benchmark and risk-free rate are saved to the profile. The local value shows the choice at
  // once, before the save comes back.
  const metadata = profile?.user_metadata ?? null;
  const savedBenchmark = typeof metadata?.t212_benchmark === 'string' ? metadata.t212_benchmark : DEFAULT_BENCHMARK;
  const savedRiskFree = typeof metadata?.t212_risk_free_rate === 'number' ? metadata.t212_risk_free_rate : null;
  const [benchmarkChoice, setBenchmarkChoice] = useState<string | null>(null);
  const [riskFreeChoice, setRiskFreeChoice] = useState<number | null | undefined>(undefined);
  const [riskFreeDraft, setRiskFreeDraft] = useState<string | null>(null);
  const [riskFreeError, setRiskFreeError] = useState(false);
  const benchmark = benchmarkChoice ?? savedBenchmark;
  const riskFree = riskFreeChoice === undefined ? savedRiskFree : riskFreeChoice;
  const [deleteHistory, setDeleteHistory] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('market_value');
  const [sortDesc, setSortDesc] = useState(true);

  const {
    data: connection,
    isLoading: connectionLoading,
    error: connectionError,
    refetch: refetchConnection,
    isFetching: connectionFetching,
  } = useQuery({
    queryKey: ['trading212', 'connection'],
    queryFn: async () => (await trading212Api.getConnection()).data,
    enabled,
  });

  const isConnected = connection?.connected === true;

  const { data: positionsData, isLoading: positionsLoading } = useQuery({
    queryKey: ['trading212', 'positions', viewCurrency],
    queryFn: async () => (await trading212Api.getPositions(viewCurrency)).data,
    enabled: enabled && isConnected,
    placeholderData: keepPreviousData,
  });

  const {
    data: historyData,
    isLoading: historyLoading,
    isPlaceholderData: historySwitching,
  } = useQuery({
    queryKey: ['trading212', 'history', span, viewCurrency],
    queryFn: async () => (await trading212Api.getHistory(span, viewCurrency)).data,
    enabled: enabled && isConnected,
    // Switching the span keeps the current line (dimmed) until the new one arrives.
    placeholderData: keepPreviousData,
  });

  const {
    data: metrics,
    isLoading: metricsLoading,
    isPlaceholderData: metricsSwitching,
    error: metricsError,
    refetch: refetchMetrics,
    isFetching: metricsFetching,
  } = useQuery({
    queryKey: ['trading212', 'metrics', span, viewCurrency, benchmark, riskFree],
    queryFn: async () => {
      const data = (await trading212Api.getMetrics({ span, baseCurrency: viewCurrency, benchmark, riskFreeRate: riskFree })).data;
      // Anything without the lists the page maps over is shown as a load error, never rendered.
      if (!data || !Array.isArray(data.series) || !Array.isArray(data.benchmarks) || !Array.isArray(data.income)) {
        throw new Error('Unexpected response from the server.');
      }
      return data;
    },
    enabled: enabled && isConnected,
    placeholderData: keepPreviousData,
    // A failure here is shown with its own retry button; three silent retries only kept the
    // skeletons up for several seconds first.
    retry: 1,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['trading212'] });
    queryClient.invalidateQueries({ queryKey: ['net-worth'] });
  };

  const connectMutation = useMutation({
    mutationFn: () => trading212Api.connect({ api_key: apiKey, api_secret: apiSecret }),
    onSuccess: () => {
      notify.success(t('pages.trading212.connected'), { description: t('pages.trading212.connectSuccess') });
      setApiKey('');
      setApiSecret('');
      invalidateAll();
    },
    onError: (error) => {
      notify.error(t('pages.trading212.connectFailed'), { description: getErrorMessage(error, t('common.unknownError')) });
    },
  });

  const syncMutation = useMutation({
    mutationFn: () => trading212Api.sync(),
    onSuccess: (res) => {
      if (res.success) {
        notify.success(t('pages.trading212.syncSuccess'));
      } else {
        notify.error(t('pages.trading212.syncFailed'), { description: res.message });
      }
      invalidateAll();
    },
    onError: (error) => {
      notify.error(t('pages.trading212.syncFailed'), { description: getErrorMessage(error, t('common.unknownError')) });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: () => trading212Api.disconnect(deleteHistory),
    onSuccess: () => {
      notify.success(t('pages.trading212.disconnectSuccess'));
      setDeleteHistory(false);
      invalidateAll();
    },
    onError: (error) => {
      notify.error(t('pages.trading212.disconnectFailed'), { description: getErrorMessage(error, t('common.unknownError')) });
    },
  });

  const title = (
    <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">{t('pages.trading212.title')}</h1>
  );

  if (flagLoading) {
    return (
      <div aria-busy="true">
        {title}
        <div className="mt-10 space-y-6">
          <div className="grid grid-cols-2 gap-8 lg:grid-cols-3">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}
          </div>
          <Skeleton className="h-[13rem] w-full" />
        </div>
      </div>
    );
  }

  if (!enabled) {
    return (
      <div>
        {title}
        <EmptyState
          icon={<LineChartIcon className="h-8 w-8 text-muted-foreground" />}
          title={t('pages.trading212.notEnabledTitle')}
          description={t('pages.trading212.notEnabledDescription')}
        />
      </div>
    );
  }

  if (connectionError && !connection) {
    return (
      <div>
        {title}
        <div role="alert" className="flex min-h-[20rem] flex-col items-center justify-center gap-4 text-center">
          <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
          <div>
            <p className="font-medium">{t('pages.trading212.loadFailed')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{getErrorMessage(connectionError, t('common.unknownError'))}</p>
          </div>
          <Button variant="outline" onClick={() => refetchConnection()} disabled={connectionFetching}>
            {t('common.retry')}
          </Button>
        </div>
      </div>
    );
  }

  if (connectionLoading) {
    return (
      <div aria-busy="true">
        {title}
        <Skeleton className="mt-10 h-24 w-full max-w-md" />
      </div>
    );
  }

  // ---- Not connected: the connect form ----------------------------------------------------------
  if (!isConnected) {
    return (
      <div>
        {title}
        <form
          noValidate
          className="mt-10 max-w-md"
          onSubmit={(event) => {
            event.preventDefault();
            if (apiKey && apiSecret && !connectMutation.isPending) connectMutation.mutate();
          }}
        >
          <h2 className="text-[1.125rem] font-medium tracking-[-0.01em]">{t('pages.trading212.connectTitle')}</h2>
          <p className="mt-1 text-[0.875rem] text-muted-foreground">
            {t('pages.trading212.connectDescription')}{' '}
            <a href="/privacy#trading212" target="_blank" rel="noreferrer" className="text-foreground underline decoration-foreground/30 underline-offset-4">
              {t('pages.trading212.privacyLink')}
            </a>
          </p>
          <div className="mt-6 space-y-5">
            <Field htmlFor="t212-api-key" label={t('pages.trading212.apiKeyLabel')}>
              <Input id="t212-api-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
            </Field>
            <Field htmlFor="t212-api-secret" label={t('pages.trading212.apiSecretLabel')}>
              <Input
                id="t212-api-secret"
                type="password"
                autoComplete="off"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
              />
            </Field>
          </div>
          <Button type="submit" className="mt-7 h-11 px-5" disabled={!apiKey || !apiSecret || connectMutation.isPending}>
            {connectMutation.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {t('pages.trading212.connect')}
          </Button>
        </form>
      </div>
    );
  }

  // ---- Connected ----------------------------------------------------------------------------------
  const status = connection?.last_sync_status;
  const statusText =
    status === 'auth_failed'
      ? { text: t('pages.trading212.syncStatusAuthFailed'), tone: 'text-destructive' }
      : status === 'rate_limited' || status === 'error'
        ? { text: t('pages.trading212.syncStatusError'), tone: 'text-warning' }
        : null;
  const syncedText = connection?.last_synced_at
    ? t('pages.trading212.lastSynced', { when: formatDate(connection.last_synced_at, SYNCED_AT_FORMAT) })
    : t('pages.trading212.neverSynced');

  // Every amount on this page is in the view currency, which may differ from the profile's.
  const formatCurrency = (value: number) => formatMoney(value, viewCurrency);
  const formatCurrencyCompact = (value: number) => formatMoneyCompact(value, viewCurrency, locale);
  const signedCurrency = (value: number) => `${value >= 0.005 ? '+' : ''}${formatCurrency(Math.abs(value) < 0.005 ? 0 : value)}`;

  const positions = positionsData?.positions ?? [];
  const sortValue = (position: T212Position) => position[sortBy] ?? Number.NEGATIVE_INFINITY;
  const sortedPositions = [...positions].sort((a, b) => {
    const left = sortValue(a);
    const right = sortValue(b);
    if (left === right) return 0;
    return (sortDesc ? left < right : left > right) ? 1 : -1;
  });
  const points = historyData?.points ?? [];
  const historyValues = points.map((point) => point.total_value);
  const historyDates = points.map((point) => point.snapshot_at);
  // Deposits come from T212's own transaction list and arrive only once all of it has been read
  // (null until then) -- never shown as a partial, too-low figure.
  const netDepositsTotal = historyData?.net_deposits_total ?? null;
  const historyDeposits = netDepositsTotal !== null && points.every((point) => point.net_deposits !== null)
    ? points.map((point) => point.net_deposits as number)
    : undefined;
  const historyCash = points.map((point) => (point.cash_value && Math.abs(point.cash_value) >= 0.5 ? point.cash_value : null));

  // The value is the latest synced snapshot of positions; until they load, the history's last point.
  const totalValue = positions.length > 0
    ? positions.reduce((sum, position) => sum + position.market_value, 0)
    : historyValues[historyValues.length - 1] ?? 0;
  const totalPnl = positions.reduce((sum, position) => sum + position.unrealised_pnl, 0);
  // Return on what the open positions cost, the same definition the backend uses per row.
  const totalCost = positions.reduce(
    (sum, position) => sum + (position.cost_basis ?? position.market_value - position.unrealised_pnl),
    0,
  );
  const totalPnlPct = positions.length > 0 && totalCost > 0 ? (totalPnl / totalCost) * 100 : null;
  const rawChange = historyValues.length > 1 ? historyValues[historyValues.length - 1] - historyValues[0] : 0;
  const change = Math.abs(rawChange) < 0.5 ? 0 : rawChange;
  const rawGain = netDepositsTotal === null ? null : totalValue - netDepositsTotal;
  const totalGain = rawGain === null ? null : Math.abs(rawGain) < 0.5 ? 0 : rawGain;
  // Nothing (or less than nothing) left deposited: a % of that means nothing, so none is shown.
  const totalGainPct = totalGain !== null && netDepositsTotal !== null && netDepositsTotal > 0
    ? (totalGain / netDepositsTotal) * 100
    : null;
  const spanLabel = (value: T212HistorySpan) =>
    /^\d{4}$/.test(value)
      ? value
      : t(`pages.trading212.span${value.charAt(0).toUpperCase() + value.slice(1)}` as 'pages.trading212.span7d');

  // "+5.6 %" / "−2.1 %"; a rounded zero gets no sign.
  const signedPercent = (pct: number) => {
    const formatted = formatNumber(pct / 100, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return pct >= 0.05 ? `+${formatted}` : formatted;
  };
  /** A return given as a fraction (0.052), as "+5.2 %". */
  const signedRate = (rate: number) => signedPercent(rate * 100);
  const money = (value: number) => formatMoneyWhole(value, viewCurrency);
  const formatGain = (gain: number, deposited: number) => {
    const amount = `${gain >= 0.5 ? '+' : ''}${formatCurrency(gain)}`;
    return deposited > 0 ? `${amount} (${signedPercent((gain / deposited) * 100)})` : amount;
  };
  const parts = (value: number) => formatMoneyParts(Math.abs(value) < 0.5 ? 0 : value, viewCurrency, 0);
  const DASH: Intl.NumberFormatPart[] = [{ type: 'literal', value: '—' }];
  /** Figure parts for a fraction, e.g. 0.052 → "5.2 %". The sign is added by MetricGrid. */
  const rateParts = (rate: number | null) =>
    rate === null || !Number.isFinite(rate)
      ? DASH
      : new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).formatToParts(rate);
  const ratioParts = (ratio: number | null) =>
    ratio === null || !Number.isFinite(ratio)
      ? DASH
      : new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).formatToParts(ratio);
  // The figure is drawn red below zero and green above when signed; −0.04 % rounds to "0.0 %".
  const rateValue = (rate: number | null) => (rate === null || Math.abs(rate) < 0.0005 ? 0 : rate);

  const benchmarkLabel = (key: string | null | undefined) => {
    if (!key) return '';
    const labelKey = BENCHMARK_LABEL_KEYS[key];
    if (labelKey) return t(labelKey as 'pages.trading212.benchmarkAllWorld');
    return metrics?.benchmarks.find((option) => option.key === key)?.name ?? key;
  };
  const benchmarkOptions = metrics?.benchmarks.length
    ? metrics.benchmarks
    : Object.keys(BENCHMARK_LABEL_KEYS).map((key) => ({ key, name: key, symbol: '' }));

  const metricsBusy = metricsLoading && !metrics;
  const twrSub = metrics?.twr_annualized != null
    ? t('pages.trading212.twrAnnualized', { rate: signedRate(metrics.twr_annualized) })
    : undefined;

  const overviewMetrics: Metric[] = [
    {
      key: 'value',
      label: t('pages.trading212.valueChartTitle'),
      value: totalValue,
      parts: parts(totalValue),
      loading: positionsLoading && historyLoading,
      note: t('pages.trading212.positionsCount', { count: formatNumber(positions.length) }),
    },
    ...(totalGain === null || netDepositsTotal === null
      ? []
      : [{
          key: 'gain',
          label: t('pages.trading212.totalGain'),
          value: totalGain,
          parts: parts(totalGain),
          signed: true,
          loading: historyLoading,
          sub: totalGainPct === null ? undefined : signedPercent(totalGainPct),
          note: t('pages.trading212.totalGainHint', { amount: money(netDepositsTotal) }),
        } satisfies Metric]),
    {
      key: 'xirr',
      label: t('pages.trading212.xirr'),
      value: rateValue(metrics?.xirr_all_time ?? null),
      parts: rateParts(metrics?.xirr_all_time ?? null),
      signed: true,
      loading: metricsBusy,
      note: metrics && metrics.xirr_all_time === null ? t('pages.trading212.notEnoughData') : t('pages.trading212.xirrHint'),
    },
    {
      key: 'twr',
      label: t('pages.trading212.twr'),
      value: rateValue(metrics?.twr ?? null),
      parts: rateParts(metrics?.twr ?? null),
      signed: true,
      loading: metricsBusy,
      sub: twrSub,
      note: t('pages.trading212.twrHint', { span: spanLabel(span) }),
    },
    {
      key: 'pnl',
      label: t('pages.trading212.unrealisedPnl'),
      value: Math.abs(totalPnl) < 0.5 ? 0 : totalPnl,
      parts: parts(totalPnl),
      signed: true,
      loading: positionsLoading,
      sub: totalPnlPct === null ? undefined : signedPercent(totalPnlPct),
      note: t('pages.trading212.unrealisedHint'),
    },
    {
      key: 'change',
      label: t('pages.netWorth.change'),
      value: change,
      parts: parts(change),
      signed: true,
      loading: historyLoading,
      note: t('pages.trading212.changeOver', { span: spanLabel(span) }),
    },
  ];

  const riskNote = (hint: string) =>
    metrics && !metrics.risk_reliable && metrics.risk_samples > 0
      ? t('pages.trading212.riskEarly', { count: formatNumber(metrics.risk_samples) })
      : hint;
  const performanceMetrics: Metric[] = [
    {
      key: 'twr',
      label: t('pages.trading212.twr'),
      value: rateValue(metrics?.twr ?? null),
      parts: rateParts(metrics?.twr ?? null),
      signed: true,
      loading: metricsBusy,
      sub: twrSub,
      note: t('pages.trading212.twrHint', { span: spanLabel(span) }),
    },
    {
      key: 'benchmark',
      label: t('pages.trading212.benchmark'),
      value: rateValue(metrics?.benchmark_return ?? null),
      parts: rateParts(metrics?.benchmark_return ?? null),
      signed: true,
      loading: metricsBusy,
      note: metrics && metrics.benchmark_return === null
        ? t('pages.trading212.benchmarkNoPrices')
        : t('pages.trading212.benchmarkHint', { name: benchmarkLabel(metrics?.benchmark_key ?? benchmark) }),
    },
    {
      key: 'drawdown',
      label: t('pages.trading212.maxDrawdown'),
      value: rateValue(metrics?.max_drawdown ?? null),
      parts: rateParts(metrics?.max_drawdown ?? null),
      loading: metricsBusy,
      note: t('pages.trading212.maxDrawdownHint'),
    },
    {
      key: 'volatility',
      label: t('pages.trading212.volatility'),
      value: metrics?.volatility ?? 0,
      parts: rateParts(metrics?.volatility ?? null),
      loading: metricsBusy,
      note: riskNote(t('pages.trading212.volatilityHint')),
    },
    {
      key: 'sharpe',
      label: t('pages.trading212.sharpe'),
      value: metrics?.sharpe ?? 0,
      parts: ratioParts(metrics?.sharpe ?? null),
      loading: metricsBusy,
      note: riskNote(
        t('pages.trading212.sharpeHint', {
          rate: metrics ? formatNumber(metrics.risk_free_rate, { style: 'percent', maximumFractionDigits: 2 }) : '…',
        }),
      ),
    },
  ];

  const toggleSort = (column: SortKey) => {
    if (sortBy === column) {
      setSortDesc((prev) => !prev);
    } else {
      setSortBy(column);
      setSortDesc(true);
    }
  };

  /**
   * A sortable header is a real <button> inside the <th>, not a clickable <th>: the sort
   * has to be reachable by Tab/Enter, and `aria-sort` carries the current order that the
   * arrow glyph only draws. Written as a function rather than a nested component so the
   * button keeps its identity — and therefore keyboard focus — across re-sorts.
   */
  const sortableHead = (column: SortKey, label: string, title?: string) => (
    <TableHead className="text-right" aria-sort={sortBy === column ? (sortDesc ? 'descending' : 'ascending') : 'none'}>
      <button
        type="button"
        onClick={() => toggleSort(column)}
        title={title}
        className={cn(
          'inline-flex select-none items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          sortBy === column && 'text-foreground',
        )}
      >
        {label}
        <span aria-hidden="true" className={cn('w-2.5', sortBy !== column && 'invisible')}>{sortDesc ? '↓' : '↑'}</span>
      </button>
    </TableHead>
  );

  /**
   * Per-share prices are quoted in the instrument's own currency — a Xetra-listed ETF is priced
   * in EUR no matter that the account and this dashboard are in CZK — so they are formatted
   * with that currency, not the user's. Value and P/L stay in the view currency; mixing the
   * two within a row is intentional and matches how T212 itself shows a position.
   *
   * instrument_currency null means the backend couldn't resolve the quote currency, so the
   * number is shown unlabelled with a marker rather than pinned to a currency we'd be guessing.
   */
  const priceCell = (amount: number, instrumentCurrency: string | null) => (
    <SensitiveValue>
      {formatMoneyForeign(amount, instrumentCurrency)}
      {!instrumentCurrency && (
        <span className="ml-1 cursor-help text-muted-foreground" title={t('pages.trading212.unknownCurrency')}>
          ?
        </span>
      )}
    </SensitiveValue>
  );

  const toneOf = (value: number) => (value > 0 ? 'text-success' : value < 0 ? 'text-destructive' : 'text-muted-foreground');

  const chartAria = isPrivacyMode || historyValues.length === 0
    ? t('pages.trading212.chartAria', { span: spanLabel(span) })
    : t('pages.trading212.chartAriaDetail', { span: spanLabel(span), amount: formatCurrency(historyValues[historyValues.length - 1]) });

  // Past calendar years with data, newest first; the chosen one stays listed while metrics load.
  const spanOptions: T212HistorySpan[] = [
    ...SPANS,
    ...[...new Set([...(metrics?.years ?? []).map(String), ...(/^\d{4}$/.test(span) ? [span] : [])])]
      .sort((a, b) => b.localeCompare(a))
      .map((year) => year as T212HistorySpan),
  ];

  const metricsErrorBlock = metricsError && !metrics && (
    <div role="alert" className="mt-6 flex flex-wrap items-center gap-3 text-[0.875rem]">
      <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
      <span>{t('pages.trading212.metricsFailed')}</span>
      <span className="text-muted-foreground">{getErrorMessage(metricsError, t('common.unknownError'))}</span>
      <Button variant="outline" size="sm" onClick={() => refetchMetrics()} disabled={metricsFetching}>
        {t('common.retry')}
      </Button>
    </div>
  );

  // ---- Tabs ----------------------------------------------------------------------------------------
  const tabLabel = (value: Tab) =>
    t(`pages.trading212.tab${value.charAt(0).toUpperCase() + value.slice(1)}` as 'pages.trading212.tabOverview');
  // Arrow keys move between tabs (the WAI-ARIA tabs pattern); Tab itself goes to the panel.
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
    setTab(next);
    document.getElementById(`t212-tab-${next}`)?.focus();
  };

  // ---- Overview: gain split ------------------------------------------------------------------------
  const split = metrics?.gain_split ?? null;
  const splitRows: { key: string; label: string; value: number | null; pending?: string; title?: string }[] = split
    ? [
        { key: 'price', label: t('pages.trading212.gainPrice'), value: split.price },
        { key: 'fx', label: t('pages.trading212.gainFx'), value: split.fx, pending: t('pages.trading212.gainFxPending') },
        ...(split.realized !== null && Math.abs(split.realized) >= 0.5
          ? [{ key: 'realized', label: t('pages.trading212.gainRealized'), value: split.realized }]
          : []),
        { key: 'interest', label: t('pages.trading212.gainInterest'), value: split.interest },
        { key: 'fees', label: t('pages.trading212.gainFees'), value: split.fees },
        ...(Math.abs(split.other) >= 0.5
          ? [{ key: 'other', label: t('pages.trading212.gainOther'), value: split.other, title: t('pages.trading212.gainOtherHint') }]
          : []),
      ]
    : [];

  const overviewPanel = (
    <>
      <section aria-label={t('pages.trading212.valueChartTitle')}>
        <MetricGrid metrics={overviewMetrics} size="lg" className="grid-cols-2 lg:grid-cols-3" formatAmount={money} />

        <div className="mt-8 flex flex-wrap items-baseline justify-between gap-4">
          <h2 className="text-[0.8125rem] font-normal text-muted-foreground">{t('pages.trading212.valueOverTime')}</h2>
        </div>
        {/* Fixed height in every state, so switching span or loading never moves the page. */}
        <div className="mt-2 h-[13.125rem]">
          {historyValues.length > 0 ? (
            <div className={cn('transition-opacity', historySwitching && 'opacity-50')} aria-busy={historySwitching}>
              <ValueLineChart
                dates={historyDates}
                values={historyValues}
                locale={locale}
                formatAxis={formatCurrencyCompact}
                formatValue={formatCurrency}
                name={t('pages.trading212.valueChartTitle')}
                ariaLabel={chartAria}
                baseline={historyDeposits}
                baselineName={t('pages.trading212.deposited')}
                gainName={t('pages.trading212.gain')}
                formatGain={formatGain}
                extraRows={historyCash.some((value) => value !== null) ? [{ name: t('pages.trading212.cash'), values: historyCash }] : []}
              />
            </div>
          ) : historyLoading ? (
            <Skeleton className="h-full w-full" />
          ) : (
            <p className="flex h-full items-center justify-center text-[0.8125rem] text-muted-foreground">
              {t('pages.trading212.noHistory')}
            </p>
          )}
        </div>
      </section>

      {metricsErrorBlock}

      {split && (
        <section aria-labelledby="t212-gain-split" className="mt-12 max-w-xl lg:mt-14">
          <div className="flex items-baseline justify-between gap-4 border-b border-foreground/30 pb-3">
            <h2 id="t212-gain-split" className="text-[1.125rem] font-medium tracking-[-0.01em]">
              {t('pages.trading212.gainSplitTitle')}
            </h2>
            <span className="text-[0.8125rem] text-muted-foreground">{t('pages.trading212.gainSplitHint')}</span>
          </div>
          <dl>
            {splitRows.map((row) => (
              <div key={row.key} className="flex items-baseline justify-between gap-4 border-b border-border py-2.5 text-[0.9375rem]">
                <dt className={cn(row.title && 'cursor-help underline decoration-dotted decoration-foreground/30 underline-offset-4')} title={row.title}>
                  {row.label}
                </dt>
                <dd className={cn('tabular-nums', row.value === null ? 'text-[0.8125rem] text-muted-foreground' : toneOf(row.value))}>
                  {row.value === null ? row.pending : <SensitiveValue>{signedCurrency(row.value)}</SensitiveValue>}
                </dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-4 py-2.5 text-[0.9375rem] font-medium">
              <dt>{t('pages.trading212.totalGain')}</dt>
              <dd className={cn('tabular-nums', toneOf(split.total))}>
                <SensitiveValue>{signedCurrency(split.total)}</SensitiveValue>
              </dd>
            </div>
          </dl>
        </section>
      )}
    </>
  );

  // ---- Performance -------------------------------------------------------------------------------
  const series = metrics?.series ?? [];
  // Index 100 = the span's first day; shown as the return since then.
  const returnValues = series.map((point) => point.twr_index / 100 - 1);
  const benchmarkValues = series.map((point) => (point.benchmark_index === null ? null : point.benchmark_index / 100 - 1));
  const percentAxis = (value: number) => formatNumber(value, { style: 'percent', maximumFractionDigits: 1 });
  const trackingClipped =
    !!metrics?.tracking_since && !!metrics.start_date && metrics.start_date <= metrics.tracking_since;

  const riskFreeShown = riskFreeDraft ?? (riskFree === null ? '' : String(Math.round(riskFree * 10000) / 100));
  const saveRiskFree = () => {
    if (riskFreeDraft === null) return;
    const text = riskFreeDraft.trim().replace(',', '.');
    const next = text === '' ? null : Number(text) / 100;
    if (next !== null && (!Number.isFinite(next) || next < RISK_FREE_MIN || next > RISK_FREE_MAX)) {
      setRiskFreeError(true);
      return;
    }
    setRiskFreeError(false);
    setRiskFreeDraft(null);
    if (next === riskFree) return;
    setRiskFreeChoice(next);
    updateProfile({ t212_risk_free_rate: next }).catch(() => setRiskFreeChoice(undefined));
  };
  const chooseBenchmark = (key: string) => {
    if (key === benchmark) return;
    setBenchmarkChoice(key);
    updateProfile({ t212_benchmark: key }).catch(() => setBenchmarkChoice(null));
  };
  const defaultRiskFree = metrics && riskFree === null ? String(Math.round(metrics.risk_free_rate * 10000) / 100) : '';

  const performancePanel = (
    <>
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <Field htmlFor="t212-benchmark" label={t('pages.trading212.benchmark')} className="w-56">
          <Select value={benchmark} onValueChange={chooseBenchmark}>
            <SelectTrigger id="t212-benchmark">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {benchmarkOptions.map((option) => (
                <SelectItem key={option.key} value={option.key}>
                  {benchmarkLabel(option.key)}
                  {option.symbol && <span className="ml-1.5 text-muted-foreground">{option.symbol}</span>}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field
          htmlFor="t212-risk-free"
          label={t('pages.trading212.riskFreeRate')}
          className="w-72"
          error={riskFreeError ? t('pages.trading212.riskFreeInvalid') : undefined}
          hint={t('pages.trading212.riskFreeHint', { currency: viewCurrency })}
        >
          <Input
            id="t212-risk-free"
            inputMode="decimal"
            autoComplete="off"
            value={riskFreeShown}
            placeholder={defaultRiskFree}
            {...fieldAria('t212-risk-free', riskFreeError ? 'invalid' : undefined)}
            onChange={(event) => {
              setRiskFreeDraft(event.target.value);
              setRiskFreeError(false);
            }}
            onBlur={saveRiskFree}
            onKeyDown={(event) => {
              if (event.key === 'Enter') saveRiskFree();
            }}
          />
        </Field>
      </div>

      {metricsErrorBlock}

      <section aria-label={t('pages.trading212.performanceTitle')} className="mt-8">
        <div className={cn('transition-opacity', metricsSwitching && 'opacity-50')} aria-busy={metricsSwitching}>
          <MetricGrid
            metrics={performanceMetrics}
            size="md"
            className="grid-cols-2 lg:grid-cols-5"
            formatAmount={money}
          />
        </div>

        <div className="mt-8 flex flex-wrap items-baseline justify-between gap-4">
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <h2 className="text-[0.8125rem] font-normal text-muted-foreground">{t('pages.trading212.performanceTitle')}</h2>
          <div className="flex items-center gap-4 text-[0.75rem] text-muted-foreground" aria-hidden="true">
            <span className="flex items-center gap-1.5">
              <i className="block h-0.5 w-4 rounded bg-primary" />
              {t('pages.trading212.portfolio')}
            </span>
            {benchmarkValues.some((value) => value !== null) && (
              <span className="flex items-center gap-1.5">
                <i className="block h-0 w-4 border-t-[1.5px] border-dashed border-muted-foreground/80" />
                {benchmarkLabel(metrics?.benchmark_key ?? benchmark)}
              </span>
            )}
          </div>
          </div>
        </div>
        <div className="mt-2 h-[16rem]">
          {series.length > 0 ? (
            <div className={cn('transition-opacity', metricsSwitching && 'opacity-50')}>
              <ValueLineChart
                dates={series.map((point) => point.date)}
                values={returnValues}
                comparison={benchmarkValues}
                comparisonName={benchmarkLabel(metrics?.benchmark_key ?? benchmark)}
                locale={locale}
                height={16}
                formatAxis={percentAxis}
                formatValue={signedRate}
                name={t('pages.trading212.portfolio')}
                ariaLabel={t('pages.trading212.performanceAria', {
                  benchmark: benchmarkLabel(metrics?.benchmark_key ?? benchmark),
                  span: spanLabel(span),
                })}
                ignorePrivacy
              />
            </div>
          ) : metricsBusy ? (
            <Skeleton className="h-full w-full" />
          ) : (
            <p className="flex h-full items-center justify-center text-[0.8125rem] text-muted-foreground">
              {t('pages.trading212.noHistory')}
            </p>
          )}
        </div>
        {trackingClipped && metrics?.tracking_since && (
          <p className="mt-3 text-[0.8125rem] text-muted-foreground">
            {t('pages.trading212.trackingSince', { date: formatDate(metrics.tracking_since) })}
          </p>
        )}
      </section>
    </>
  );

  // ---- Holdings ------------------------------------------------------------------------------------
  const holdingsPanel = (
    <section aria-labelledby="t212-positions">
      <div className="flex items-baseline justify-between gap-4 border-b border-foreground/30 pb-3">
        <h2 id="t212-positions" className="text-[1.125rem] font-medium tracking-[-0.01em]">
          {t('pages.trading212.positionsTitle')}
          <span className="ml-2.5 text-[0.8125rem] font-normal tabular-nums text-muted-foreground">
            {formatNumber(positions.length)}
          </span>
        </h2>
        {positionsData?.synced_at && (
          <span className="text-[0.8125rem] text-muted-foreground">
            {t('pages.trading212.lastSynced', { when: formatDate(positionsData.synced_at, SYNCED_AT_FORMAT) })}
          </span>
        )}
      </div>
      {positionsLoading ? (
        <div className="mt-3 space-y-3">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-9 w-full" />)}
        </div>
      ) : positions.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">{t('pages.trading212.noPositions')}</p>
      ) : (
        <>
        {/* Phones: one row per position, the way a broker app lists holdings -- what you hold on
            the left, what it's worth and how it's doing on the right. The full table only fits
            from md up; below that it scrolled sideways with Value and P/L off-screen. */}
        <ul className="md:hidden">
          {sortedPositions.map((position) => (
            <li
              key={position.ticker}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-[0.9375rem] font-medium">{position.display_ticker}</p>
                {/* The name when T212's catalogue gave one, else quantity × price. */}
                <p className="truncate text-[0.8125rem] tabular-nums text-muted-foreground">
                  {position.instrument_name ?? (
                    <SensitiveValue>
                      {formatNumber(position.quantity, { maximumFractionDigits: 6 })}
                      {' × '}
                      {formatMoneyForeign(position.current_price, position.instrument_currency)}
                    </SensitiveValue>
                  )}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="text-[0.9375rem]">
                  <SensitiveValue>{formatCurrency(position.market_value)}</SensitiveValue>
                </p>
                <p className={cn('text-[0.8125rem]', toneOf(position.unrealised_pnl))}>
                  <SensitiveValue>
                    {signedCurrency(position.unrealised_pnl)}
                    {position.unrealised_pnl_pct !== null && ` · ${signedPercent(position.unrealised_pnl_pct)}`}
                  </SensitiveValue>
                </p>
              </div>
            </li>
          ))}
        </ul>
        <Table className="hidden md:table">
          <TableHeader>
            <TableRow>
              <TableHead>{t('pages.trading212.ticker')}</TableHead>
              <TableHead className="text-right">{t('pages.trading212.quantity')}</TableHead>
              <TableHead className="text-right">{t('pages.trading212.avgPrice')}</TableHead>
              <TableHead className="text-right">{t('pages.trading212.currentPrice')}</TableHead>
              <TableHead className="text-right">{t('pages.trading212.costBasis')}</TableHead>
              {sortableHead('market_value', t('pages.trading212.marketValue'))}
              {sortableHead('unrealised_pnl', t('pages.trading212.pl'))}
              {sortableHead('contribution_pct', t('pages.trading212.contribution'), t('pages.trading212.contributionHint'))}
              {sortableHead('weight_pct', t('pages.trading212.weight'))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedPositions.map((position) => (
              <TableRow key={position.ticker}>
                <TableCell className="max-w-[16rem]">
                  <span className="font-medium">{position.display_ticker}</span>
                  {position.instrument_name && (
                    <div className="truncate text-[0.75rem] text-muted-foreground" title={position.instrument_name}>
                      {position.instrument_name}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <SensitiveValue>{formatNumber(position.quantity, { maximumFractionDigits: 6 })}</SensitiveValue>
                </TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {priceCell(position.average_price, position.instrument_currency)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{priceCell(position.current_price, position.instrument_currency)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {position.cost_basis == null ? '—' : <SensitiveValue>{formatCurrency(position.cost_basis)}</SensitiveValue>}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <SensitiveValue>{formatCurrency(position.market_value)}</SensitiveValue>
                  {/* The same value in the instrument's own currency, when that isn't the view currency. */}
                  {position.instrument_currency &&
                    position.instrument_currency !== viewCurrency &&
                    position.market_value_native !== null && (
                      <div className="text-[0.75rem] text-muted-foreground">
                        <SensitiveValue>{formatMoneyForeign(position.market_value_native, position.instrument_currency)}</SensitiveValue>
                      </div>
                    )}
                </TableCell>
                <TableCell className={cn('text-right tabular-nums', toneOf(position.unrealised_pnl))}>
                  <SensitiveValue>{signedCurrency(position.unrealised_pnl)}</SensitiveValue>
                  {position.unrealised_pnl_pct !== null && (
                    <div className="text-[0.75rem] opacity-80">
                      <SensitiveValue>{signedPercent(position.unrealised_pnl_pct)}</SensitiveValue>
                    </div>
                  )}
                  {position.fx_impact != null && Math.abs(position.fx_impact) >= 0.5 && (
                    <div className="text-[0.75rem] text-muted-foreground" title={t('pages.trading212.fxImpactHint')}>
                      <SensitiveValue>{t('pages.trading212.fxImpactShort', { amount: signedCurrency(position.fx_impact) })}</SensitiveValue>
                    </div>
                  )}
                </TableCell>
                <TableCell className={cn('text-right tabular-nums', position.contribution_pct == null ? 'text-muted-foreground' : toneOf(position.contribution_pct))}>
                  {position.contribution_pct == null ? '—' : <SensitiveValue>{signedPercent(position.contribution_pct)}</SensitiveValue>}
                </TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  <SensitiveValue>
                    {formatNumber(position.weight_pct / 100, { style: 'percent', maximumFractionDigits: 1 })}
                  </SensitiveValue>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </>
      )}
    </section>
  );

  // ---- Income --------------------------------------------------------------------------------------
  const income = [...(metrics?.income ?? [])].reverse();
  const incomeMetrics: Metric[] = [
    {
      key: 'interest',
      label: t('pages.trading212.interestTotal'),
      value: metrics?.interest_total ?? 0,
      parts: parts(metrics?.interest_total ?? 0),
      signed: true,
      loading: metricsBusy,
      note: t('pages.trading212.incomeAllTime'),
    },
    {
      key: 'fees',
      label: t('pages.trading212.feesTotal'),
      value: metrics?.fees_total ?? 0,
      parts: parts(metrics?.fees_total ?? 0),
      loading: metricsBusy,
      note: t('pages.trading212.incomeAllTime'),
    },
  ];
  const incomePanel = (
    <>
      <MetricGrid metrics={incomeMetrics} size="lg" className="grid-cols-2 lg:max-w-2xl" formatAmount={money} />
      {metricsErrorBlock}
      <section aria-labelledby="t212-income" className="mt-12 max-w-2xl lg:mt-14">
        <div className="border-b border-foreground/30 pb-3">
          <h2 id="t212-income" className="text-[1.125rem] font-medium tracking-[-0.01em]">{t('pages.trading212.incomeTitle')}</h2>
        </div>
        {metricsBusy ? (
          <div className="mt-3 space-y-3">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 w-full" />)}
          </div>
        ) : income.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">{t('pages.trading212.noIncome')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('pages.trading212.month')}</TableHead>
                <TableHead className="text-right">{t('pages.trading212.interest')}</TableHead>
                <TableHead className="text-right">{t('pages.trading212.fees')}</TableHead>
                <TableHead className="text-right">{t('pages.trading212.net')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {income.map((row) => (
                <TableRow key={row.month}>
                  <TableCell>{formatDate(`${row.month}-01`, { year: 'numeric', month: 'long' })}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <SensitiveValue>{formatCurrency(row.interest)}</SensitiveValue>
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    <SensitiveValue>{formatCurrency(row.fees)}</SensitiveValue>
                  </TableCell>
                  <TableCell className={cn('text-right tabular-nums', toneOf(row.interest + row.fees))}>
                    <SensitiveValue>{signedCurrency(row.interest + row.fees)}</SensitiveValue>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </>
  );

  const panels: Record<Tab, JSX.Element> = {
    overview: overviewPanel,
    performance: performancePanel,
    holdings: holdingsPanel,
    income: incomePanel,
  };

  return (
    <div>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          {title}
          <p className="mt-1 text-[0.8125rem] text-muted-foreground">
            {t('pages.trading212.connected')}
            <span aria-hidden="true"> · </span>
            {syncedText}
            {statusText && (
              <>
                <span aria-hidden="true"> · </span>
                <span className={statusText.tone}>{statusText.text}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="outline" onClick={() => syncMutation.mutate()} disabled={syncMutation.isPending} className="h-11 px-4">
            <RefreshCw className={cn(syncMutation.isPending && 'animate-spin')} aria-hidden="true" />
            {t('pages.trading212.syncNow')}
          </Button>
          <AlertDialog onOpenChange={(open) => !open && setDeleteHistory(false)}>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" className="h-11 px-4 text-muted-foreground hover:text-destructive">
                {t('pages.trading212.disconnect')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('pages.trading212.disconnectTitle')}</AlertDialogTitle>
                <AlertDialogDescription>{t('pages.trading212.disconnectDescription')}</AlertDialogDescription>
              </AlertDialogHeader>
              <div className="flex items-start gap-2.5 py-2">
                <Checkbox
                  id="t212-delete-history"
                  checked={deleteHistory}
                  onCheckedChange={(checked) => setDeleteHistory(checked === true)}
                  className="mt-0.5"
                />
                <Label htmlFor="t212-delete-history" className="text-sm font-normal leading-snug">
                  {t('pages.trading212.deleteHistoryLabel')}
                </Label>
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => disconnectMutation.mutate()}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {t('pages.trading212.disconnectConfirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </header>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-border lg:mt-8">
        <div role="tablist" aria-label={t('pages.trading212.tabsLabel')} className="-mb-px flex gap-5 overflow-x-auto">
          {TABS.map((value) => (
            <button
              key={value}
              id={`t212-tab-${value}`}
              type="button"
              role="tab"
              aria-selected={tab === value}
              aria-controls="t212-panel"
              tabIndex={tab === value ? 0 : -1}
              onClick={() => setTab(value)}
              onKeyDown={onTabKey}
              className={cn(
                'whitespace-nowrap border-b-2 pb-2.5 text-[0.9375rem] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab === value ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {tabLabel(value)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4 pb-2">
        {PERIOD_TABS.includes(tab) && (
          <div className="flex items-center gap-2">
            <Label htmlFor="t212-period" className="text-[0.8125rem] font-normal text-muted-foreground">
              {t('pages.trading212.period')}
            </Label>
            <Select value={span} onValueChange={setSpan}>
              <SelectTrigger id="t212-period" className="h-8 w-[5.5rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {spanOptions.map((value) => (
                  <SelectItem key={value} value={value}>{spanLabel(value)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="flex items-center gap-2" title={t('pages.trading212.viewCurrencyHint')}>
          <Label htmlFor="t212-view-currency" className="text-[0.8125rem] font-normal text-muted-foreground">
            {t('pages.trading212.viewCurrency')}
          </Label>
          <Select value={viewCurrency} onValueChange={(value) => setViewCurrency(value === userCurrency ? '' : value)}>
            <SelectTrigger id="t212-view-currency" className="h-8 w-[5.5rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUPPORTED_CURRENCIES.map((code) => (
                <SelectItem key={code} value={code}>{code}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        </div>
      </div>

      <div id="t212-panel" role="tabpanel" aria-labelledby={`t212-tab-${tab}`} className="mt-8 lg:mt-10">
        {panels[tab]}
      </div>
    </div>
  );
}
