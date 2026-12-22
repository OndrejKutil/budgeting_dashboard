import { useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { usePrivacyMode } from '@/contexts/privacy-context';
import { useUser } from '@/contexts/user-context';
import { investmentTaxApi } from '@/lib/api/endpoints';
import type { InvestmentsData, TaxHolding, TaxLot, TaxOverview } from '@/lib/api/types';
import { formatMoneyParts, formatMoneyWhole } from '@/lib/currency';
import type { DashboardTranslationKey } from '@/lib/i18n';
import { estimateSale, sliderStep } from '@/lib/investments/tax';
import { cn } from '@/lib/utils';
import { GetPurchasesDialog, PurchaseSources } from './GetPurchases';

const CURRENCY = 'CZK';
const DAY_MS = 86_400_000;
/** A purchase this close to its tax-free day is highlighted. */
const SOON_DAYS = 31;

/** Drawn by hand: with the amber accent, Chrome gives its own slider an almost black track in the light theme. */
const SLIDER_CLASS = cn(
  'h-8 w-full cursor-pointer appearance-none rounded-full bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  '[&::-webkit-slider-runnable-track]:h-2 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,hsl(var(--primary))_var(--filled),hsl(var(--foreground)/0.15)_var(--filled))]',
  '[&::-webkit-slider-thumb]:-mt-1 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary',
  '[&::-moz-range-track]:h-2 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-foreground/15 [&::-moz-range-progress]:h-2 [&::-moz-range-progress]:rounded-full [&::-moz-range-progress]:bg-primary',
  '[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary',
);

const money = (value: number) => formatMoneyWhole(Math.abs(value) < 0.5 ? 0 : value, CURRENCY);
/** The amount without the currency, for figures that show it separately. */
const bareAmount = (value: number) =>
  formatMoneyParts(value, CURRENCY, 0)
    .filter((part) => part.type !== 'currency' && part.type !== 'literal')
    .map((part) => part.value)
    .join('');
const signedMoney = (value: number) => `${value >= 0.5 ? '+' : ''}${money(value)}`;
/** A plain date as local midnight; `new Date('2026-11-09')` would be UTC and can show the day before. */
const localDay = (date: string) => new Date(`${date}T00:00:00`);
const daysUntil = (date: string) => Math.round((localDay(date).getTime() - new Date().setHours(0, 0, 0, 0)) / DAY_MS);

export function TaxTab({ data }: { data: InvestmentsData }) {
  const { t } = useUser();
  const [getPurchasesOpen, setGetPurchasesOpen] = useState(false);
  const [holdingKey, setHoldingKey] = useState<string | null>(null);

  const { data: tax, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['investments', 'tax'],
    queryFn: investmentTaxApi.getOverview,
  });

  if (isLoading) return <TaxSkeleton />;
  if (!tax) {
    return (
      <QueryErrorState
        title={t('pages.investmentTax.loadFailed')}
        error={error}
        fallback={t('common.unknownError')}
        onRetry={() => refetch()}
        retrying={isFetching}
      />
    );
  }

  const known = tax.holdings.filter((holding) => holding.lots.length > 0);
  if (known.length === 0 && tax.purchases === 'none') return <TaxEmpty tax={tax} />;

  const selected = known.find((holding) => holding.key === holdingKey)
    ?? known.find((holding) => holding.purchases === 'complete')
    ?? known[0];

  return (
    <div className="flex flex-col gap-8 sm:gap-10">
      {tax.purchases !== 'complete' && tax.t212.available && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border border-border px-[1.125rem] py-4">
          <p className="min-w-0 flex-1 basis-64 text-sm leading-relaxed">
            {t(tax.t212.reading ? 'pages.investmentTax.reading' : 'pages.investmentTax.missing')}
          </p>
          <Button variant="outline" className="h-11 px-[1.125rem]" onClick={() => setGetPurchasesOpen(true)}>
            {t('pages.investmentTax.getPurchases')}
          </Button>
        </div>
      )}

      <div className="contents lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.375fr)] lg:gap-14">
        <SoldThisYear tax={tax} />
        <NextTaxFree tax={tax} />
      </div>

      {selected && (
        <>
          {/* Keyed by holding: another one has another range, so the amount starts over. */}
          <WhatIfSell key={selected.key} tax={tax} holding={selected} />
          <Purchases holding={selected} holdings={known} onSelect={setHoldingKey} />
        </>
      )}

      <p className="order-last max-w-[47.5rem] text-[0.8125rem] leading-relaxed text-muted-foreground">
        {t('pages.investmentTax.disclaimer')}
        {data.currency !== CURRENCY && ` ${t('pages.investmentTax.onlyCzk')}`}
      </p>

      <GetPurchasesDialog open={getPurchasesOpen} onOpenChange={setGetPurchasesOpen} connected={tax.t212.connected} />
    </div>
  );
}

function TaxEmpty({ tax }: { tax: TaxOverview }) {
  const { t } = useUser();
  const lead = 'max-w-[40rem] text-[1.375rem] font-light leading-snug tracking-tight sm:text-[1.625rem]';
  if (!tax.t212.available) return <p className={lead}>{t('pages.investmentTax.emptyManual')}</p>;
  if (tax.t212.reading) return <p className={lead}>{t('pages.investmentTax.readingFirst')}</p>;
  return (
    <div className="flex max-w-[56.25rem] flex-col gap-7">
      <p className={lead}>{t('pages.investmentTax.getPurchasesHint')}</p>
      <PurchaseSources connected={tax.t212.connected} className="sm:flex-row" />
      <p className="text-[0.8125rem] text-muted-foreground">{t('pages.investmentTax.typedInHint')}</p>
    </div>
  );
}

function SoldThisYear({ tax }: { tax: TaxOverview }) {
  const { t } = useUser();
  const title = t('pages.investmentTax.soldIn', { year: tax.year });
  const limit = money(tax.limit);
  return (
    <section className="flex min-w-0 flex-col gap-2.5 sm:gap-[1.125rem]">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-sm text-muted-foreground sm:text-[1.125rem] sm:font-medium sm:leading-normal sm:text-foreground">{title}</h2>
        <span className="text-sm sm:hidden">
          <SensitiveValue>{t('pages.investmentTax.soldOfLimit', { sold: bareAmount(tax.sold), limit })}</SensitiveValue>
        </span>
      </div>
      <div className="hidden text-[2.625rem] font-light leading-[1.1] tracking-[-0.04em] sm:block">
        <SensitiveValue>{bareAmount(tax.sold)}</SensitiveValue>{' '}
        <span className="text-xl tracking-normal text-muted-foreground">{t('pages.investmentTax.ofLimit', { limit })}</span>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(1, tax.sold / tax.limit) * 100)}
      >
        <div
          className={cn('h-full', tax.sold > tax.limit ? 'bg-destructive' : 'bg-primary')}
          style={{ width: `${Math.min(1, tax.sold / tax.limit) * 100}%` }}
        />
      </div>
      <p className="hidden text-[0.8125rem] leading-relaxed text-muted-foreground sm:block">
        {t('pages.investmentTax.limitHint', { limit })}
      </p>
    </section>
  );
}

function NextTaxFree({ tax }: { tax: TaxOverview }) {
  const { t, locale, formatDate, formatNumber } = useUser();

  const inTime = (date: string) => {
    const days = daysUntil(date);
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (days <= SOON_DAYS) return relative.format(days, 'day');
    const months = Math.round(days / 30.44);
    return months < 24 ? relative.format(months, 'month') : relative.format(Math.round(months / 12), 'year');
  };
  const piecesWorth = (quantity: number, ticker: string, value: number) => {
    const category = new Intl.PluralRules(locale).select(quantity);
    // Czech has a form of its own for fractions ("1,5 kusu").
    const suffix = !Number.isInteger(quantity) ? 'Part' : category === 'one' ? 'One' : category === 'few' ? 'Few' : 'Many';
    return t(`pages.investmentTax.piecesWorth${suffix}` as DashboardTranslationKey, {
      count: formatNumber(quantity, { maximumFractionDigits: 4 }),
      ticker,
      amount: money(value),
    });
  };

  return (
    <section className="order-2 flex min-w-0 flex-col gap-2.5 lg:order-none">
      <h2 className="text-[1.125rem] font-medium leading-normal">{t('pages.investmentTax.nextTitle')}</h2>
      {tax.next_tax_free.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">
          {t(tax.purchases === 'complete' ? 'pages.investmentTax.nextNone' : 'pages.investmentTax.nextUnknown')}
        </p>
      ) : (
        <ul>
          {tax.next_tax_free.map((item) => (
            <li
              key={`${item.date}-${item.ticker}`}
              className="flex min-h-[3.25rem] flex-wrap items-center gap-x-4 gap-y-0.5 border-b border-border py-2.5 text-[0.9375rem] sm:flex-nowrap"
            >
              <span className="text-sm text-muted-foreground sm:w-[6.875rem] sm:shrink-0">{formatDate(localDay(item.date))}</span>
              <SensitiveValue className="order-last w-full sm:order-none sm:w-auto sm:flex-1">
                {piecesWorth(item.quantity, item.ticker, item.value)}
              </SensitiveValue>
              <span className="ml-auto whitespace-nowrap text-sm text-muted-foreground">{inTime(item.date)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function WhatIfSell({ tax, holding }: { tax: TaxOverview; holding: TaxHolding }) {
  const { t } = useUser();
  const { isPrivacyMode } = usePrivacyMode();
  const max = Math.floor(holding.value);
  const step = sliderStep(max);
  const [amount, setAmount] = useState(() => Math.round(max / 2 / step) * step);
  // What is being typed; the formatted amount comes back when the field is left.
  const [draft, setDraft] = useState<string | null>(null);

  const heading = (
    <div className="hidden border-b border-foreground/35 pb-2.5 sm:block">
      <h2 className="text-[1.125rem] font-medium">
        {t('pages.investmentTax.whatIfTitle')}{' '}
        <span className="ml-1.5 text-[0.8125rem] font-normal text-muted-foreground">{t('pages.investmentTax.whatIfHint')}</span>
      </h2>
    </div>
  );
  if (holding.purchases !== 'complete') {
    return (
      <section className="flex flex-col gap-[1.125rem]">
        {heading}
        <p className="text-sm text-muted-foreground">{t('pages.investmentTax.whatIfUnknown', { ticker: holding.ticker })}</p>
      </section>
    );
  }

  const change = (text: string) => {
    const value = Number(text.replace(/\s/g, '').replace(',', '.'));
    if (Number.isFinite(value)) setAmount(Math.min(max, Math.max(0, value)));
  };

  const estimate = estimateSale(tax, holding, amount);
  const limit = money(tax.limit);
  const over = money(estimate.sold - tax.limit);
  const canStillSell = Math.floor(tax.limit - tax.sold);
  const january = tax.year > new Date().getFullYear()
    ? t('pages.investmentTax.januaryOf', { year: tax.year + 1 })
    : t('pages.investmentTax.january');

  let why: string;
  let tip: string | null;
  if (!estimate.overLimit) {
    why = t('pages.investmentTax.within');
    tip = t('pages.investmentTax.tipMore', { amount: money(Math.floor(tax.limit - estimate.sold)) });
  } else if (estimate.tax < 0.5) {
    why = t('pages.investmentTax.overNoGain', { over });
    tip = null;
  } else {
    why = t('pages.investmentTax.over', { over });
    if (tax.gain >= 0.5) why += ` ${t('pages.investmentTax.overEarlier', { gain: money(tax.gain) })}`;
    if (canStillSell < 1) tip = t('pages.investmentTax.tipUsedUp', { january, limit });
    else {
      tip = t(amount - canStillSell > tax.limit ? 'pages.investmentTax.tipParts' : 'pages.investmentTax.tipRest', {
        amount: money(canStillSell), january, limit,
      });
    }
  }

  const rows = [
    { label: t('pages.investmentTax.soldWithSale'), value: estimate.sold },
    { label: t('pages.investmentTax.fromOlder'), value: estimate.olderThanThreeYears },
    { label: t('pages.investmentTax.taxableGain'), value: estimate.taxedGain },
  ];
  const sellLabel = t('pages.investmentTax.sellWorth', { ticker: holding.ticker });

  return (
    <section className="flex min-w-0 flex-col gap-[1.125rem]" aria-label={t('pages.investmentTax.whatIfTitle')}>
      {heading}
      <div className="grid gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:grid-rows-[auto_1fr] lg:gap-y-[1.375rem]">
        <div className="flex flex-col gap-[1.125rem]">
          <label className="block">
            <span className="text-[0.8125rem] text-muted-foreground">{sellLabel}</span>
            <input
              inputMode="numeric"
              autoComplete="off"
              value={draft ?? bareAmount(amount)}
              onFocus={() => setDraft(bareAmount(amount))}
              onChange={(event) => {
                setDraft(event.target.value);
                change(event.target.value);
              }}
              onBlur={() => setDraft(null)}
              className={cn(
                'block h-[3.75rem] w-full rounded-none border-0 border-b border-foreground/50 bg-transparent p-0 text-[2.625rem] font-light tracking-[-0.04em] tabular-nums transition-colors',
                'hover:border-foreground/70 focus-visible:border-primary focus-visible:shadow-[0_1px_0_0_hsl(var(--primary))] focus-visible:outline-none dark:border-foreground/40',
                isPrivacyMode && 'blur-[9px] focus:blur-none',
              )}
            />
          </label>
          <input
            type="range"
            aria-label={t('pages.investmentTax.amountToSell')}
            aria-valuetext={money(amount)}
            min={0}
            max={max}
            step={step}
            value={amount}
            onChange={(event) => {
              setDraft(null);
              setAmount(Number(event.target.value));
            }}
            style={{ '--filled': `${max > 0 ? (amount / max) * 100 : 0}%` } as CSSProperties}
            className={SLIDER_CLASS}
          />
        </div>
        <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1" aria-live="polite">
          <div className="text-sm text-muted-foreground">{t('pages.investmentTax.estimatedTax')}</div>
          <div
            className={cn(
              'whitespace-nowrap text-[3.5rem] font-light leading-[1.15] tracking-[-0.04em]',
              estimate.tax >= 0.5 ? 'text-destructive' : 'text-success',
            )}
          >
            <SensitiveValue>{bareAmount(estimate.tax)}</SensitiveValue>{' '}
            <span className="text-2xl text-muted-foreground">Kč</span>
          </div>
          <SensitiveValue className="mb-3.5 mt-1 block text-[0.9375rem] leading-normal">{why}</SensitiveValue>
          <dl>
            {rows.map((row) => (
              <div key={row.label} className="flex min-h-11 items-center justify-between gap-4 border-b border-border text-sm">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="whitespace-nowrap"><SensitiveValue>{money(row.value)}</SensitiveValue></dd>
              </div>
            ))}
          </dl>
        </div>
        {tip && (
          <div className="self-start rounded-2xl border border-border px-4 py-3.5 text-sm leading-relaxed sm:px-[1.125rem] sm:py-4">
            <SensitiveValue className="block">{tip}</SensitiveValue>
          </div>
        )}
      </div>
    </section>
  );
}

function Purchases({ holding, holdings, onSelect }: {
  holding: TaxHolding;
  holdings: TaxHolding[];
  onSelect: (key: string) => void;
}) {
  const { t, formatDate, formatNumber } = useUser();
  const title = t('pages.investmentTax.purchasesOf', { ticker: holding.ticker });
  const lots = holding.lots.map((lot, index) => ({
    key: `${lot.bought_on}-${index}`,
    lot,
    bought: formatDate(localDay(lot.bought_on)),
    pieces: formatNumber(lot.quantity, { maximumFractionDigits: 4 }),
    worth: money(lot.quantity * holding.price),
    gain: lot.quantity * (holding.price - lot.unit_cost),
  }));
  const gainClass = (gain: number) => (gain >= 0.5 ? 'text-success' : gain <= -0.5 ? 'text-destructive' : undefined);

  return (
    <section className="order-3 min-w-0 lg:order-none">
      <div className="flex items-center justify-between gap-4 border-b border-foreground/35 pb-2">
        <h2 className="min-w-0 text-[1.125rem] font-medium">
          {title}
          <span className="ml-2.5 text-[0.8125rem] font-normal text-muted-foreground">{holding.lots.length}</span>
        </h2>
        {holdings.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="-mr-3.5 shrink-0 font-normal text-muted-foreground">
                {t('pages.investmentTax.otherHoldings')}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 max-w-[20rem] overflow-y-auto">
              <DropdownMenuRadioGroup value={holding.key} onValueChange={onSelect}>
                {holdings.map((option) => (
                  <DropdownMenuRadioItem key={option.key} value={option.key}>{option.ticker}</DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <div className="hidden pt-3 sm:block">
        <Table aria-label={title} className="table-fixed">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-[18%]">{t('pages.investmentTax.bought')}</TableHead>
              <TableHead className="w-[12%]">{t('pages.investmentTax.pieces')}</TableHead>
              <TableHead className="w-[20%]">{t('pages.investmentTax.worthToday')}</TableHead>
              <TableHead className="w-[20%]">{t('pages.investmentTax.gain')}</TableHead>
              <TableHead className="w-[30%] text-right">{t('pages.investmentTax.threeYearRule')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lots.map(({ key, lot, bought, pieces, worth, gain }) => (
              <TableRow key={key}>
                <TableCell>{bought}</TableCell>
                <TableCell><SensitiveValue>{pieces}</SensitiveValue></TableCell>
                <TableCell><SensitiveValue>{worth}</SensitiveValue></TableCell>
                <TableCell><SensitiveValue className={gainClass(gain)}>{signedMoney(gain)}</SensitiveValue></TableCell>
                <TableCell className="text-right"><ThreeYears lot={lot} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="sm:hidden" aria-label={title}>
        {lots.map(({ key, lot, bought, pieces, worth, gain }) => (
          <li key={key} className="space-y-2 border-b border-border py-3 text-sm">
            <div className="flex justify-between gap-4">
              <span>{bought} <SensitiveValue className="ml-1.5 text-muted-foreground">{pieces}×</SensitiveValue></span>
              <span className="whitespace-nowrap">
                <SensitiveValue>{worth}</SensitiveValue>{' '}
                <SensitiveValue className={cn('ml-1.5', gainClass(gain))}>{signedMoney(gain)}</SensitiveValue>
              </span>
            </div>
            <ThreeYears lot={lot} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** When a purchase becomes tax-free, over a thin line showing how much of the three years has passed. */
function ThreeYears({ lot }: { lot: TaxLot }) {
  const { t, formatDate } = useUser();
  const left = daysUntil(lot.tax_free_from);
  const total = (localDay(lot.tax_free_from).getTime() - localDay(lot.bought_on).getTime()) / DAY_MS;
  const passed = lot.tax_free ? 1 : Math.max(0, Math.min(1, 1 - left / total));
  const tone = lot.tax_free
    ? { text: 'text-success', bar: 'bg-success' }
    : left <= SOON_DAYS
      ? { text: 'text-primary', bar: 'bg-primary' }
      : { text: 'text-muted-foreground', bar: 'bg-muted-foreground' };
  return (
    <>
      <div className={tone.text}>
        {t(lot.tax_free ? 'pages.investmentTax.taxFreeSince' : 'pages.investmentTax.taxFreeFrom', {
          date: formatDate(localDay(lot.tax_free_from)),
        })}
      </div>
      <div className="mt-[0.4375rem] h-1 w-full overflow-hidden rounded-full bg-muted sm:ml-auto sm:max-w-[13.75rem]" aria-hidden="true">
        <div className={cn('h-full rounded-full', tone.bar)} style={{ width: `${passed * 100}%` }} />
      </div>
    </>
  );
}

function TaxSkeleton() {
  return (
    <div className="flex flex-col gap-10" aria-busy="true">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.375fr)] lg:gap-14">
        <Skeleton className="h-16 w-full sm:h-40" />
        <Skeleton className="hidden h-40 w-full lg:block" />
      </div>
      <Skeleton className="h-72 w-full" />
      <Skeleton className="h-56 w-full" />
    </div>
  );
}
