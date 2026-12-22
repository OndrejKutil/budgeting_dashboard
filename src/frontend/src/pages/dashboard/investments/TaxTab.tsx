import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData, TaxHolding, TaxLot, TaxOverview } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { GetPurchasesDialog, PurchaseSources } from './GetPurchases';
import { InfoPopover } from './InfoPopover';
import { TrySaleDialog } from './TrySaleDialog';
import { TAX_CURRENCY, bareAmount, money } from './tax-format';
import { localDay, useTaxOverview } from './use-tax-overview';

export function TaxTab({ data }: { data: InvestmentsData }) {
  const { t } = useUser();
  const [getPurchasesOpen, setGetPurchasesOpen] = useState(false);
  const [trying, setTrying] = useState(false);

  const { data: tax, isLoading, error, refetch, isFetching } = useTaxOverview();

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

  const estimable = known.filter((holding) => holding.purchases === 'complete');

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

      <div className="grid gap-x-[4.5rem] gap-y-9 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)]">
        <div className="flex min-w-0 flex-col items-start gap-7">
          <LeftToSell tax={tax} />
          {estimable.length > 0 && (
            <Button variant="outline" className="h-11 px-[1.125rem]" onClick={() => setTrying(true)}>
              {t('pages.investmentTax.trySale')}
            </Button>
          )}
        </div>
        {known.length > 0 && <TaxFreeHoldings holdings={known} />}
      </div>

      {data.currency !== TAX_CURRENCY && (
        <p className="text-[0.8125rem] text-muted-foreground">{t('pages.investmentTax.onlyCzk')}</p>
      )}

      {estimable.length > 0 && <TrySaleDialog tax={tax} holdings={estimable} open={trying} onOpenChange={setTrying} />}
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

/** The rules behind the tab, opened beside the tabs. */
export function HowTaxWorks() {
  const { t } = useUser();
  return (
    <InfoPopover label={t('pages.investmentTax.howItWorks')}>
      <p>{t('pages.investmentTax.rules')}</p>
      <p className="mt-2.5">{t('pages.investmentTax.disclaimer')}</p>
    </InfoPopover>
  );
}

function LeftToSell({ tax }: { tax: TaxOverview }) {
  const { t } = useUser();
  const used = Math.min(1, tax.sold / tax.limit);
  const label = t('pages.investmentTax.leftToSell', { year: tax.year });
  const sold = t('pages.investmentTax.soldOfLimit', { sold: bareAmount(tax.sold), limit: money(tax.limit) });
  return (
    <section className="flex w-full flex-col gap-3.5">
      <div>
        <div className="whitespace-nowrap text-[3.5rem] font-light leading-[1.1] tracking-[-0.05em] sm:text-[4.5rem]">
          <SensitiveValue>{bareAmount(Math.max(0, Math.floor(tax.limit - tax.sold)))}</SensitiveValue>{' '}
          <span className="text-[0.5em] tracking-normal text-muted-foreground">Kč</span>
        </div>
        <p className="text-[0.9375rem] text-muted-foreground">{label}</p>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={t('pages.investmentTax.limitUsed')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(used * 100)}
      >
        <div className={cn('h-full', tax.sold > tax.limit ? 'bg-destructive' : 'bg-primary')} style={{ width: `${used * 100}%` }} />
      </div>
      <p className="text-sm text-muted-foreground"><SensitiveValue>{sold}</SensitiveValue></p>
    </section>
  );
}

const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)_1.5rem]';

/** What of each holding can be sold without tax now, and when the next part joins it. */
function TaxFreeHoldings({ holdings }: { holdings: TaxHolding[] }) {
  const { t } = useUser();
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <section className="min-w-0">
      <div className={cn(COLUMNS, 'items-baseline border-b border-foreground/35 pb-2.5 text-[0.8125rem] text-muted-foreground')}>
        <h2 className="text-lg font-medium text-foreground">{t('pages.investmentTax.holdings')}</h2>
        <span className="text-right">{t('pages.investmentTax.taxFreeNow')}</span>
        <span className="hidden text-right sm:block">{t('pages.investmentTax.next')}</span>
      </div>
      <ul>
        {holdings.map((holding) => (
          <HoldingRow
            key={holding.key}
            holding={holding}
            open={opened === holding.key}
            onToggle={() => setOpened(opened === holding.key ? null : holding.key)}
          />
        ))}
      </ul>
    </section>
  );
}

function HoldingRow({ holding, open, onToggle }: { holding: TaxHolding; open: boolean; onToggle: () => void }) {
  const { t, formatDate } = useUser();
  const day = (date: string) => formatDate(localDay(date));
  const worth = (lots: TaxLot[]) => lots.reduce((sum, lot) => sum + lot.quantity, 0) * holding.price;

  const free = worth(holding.lots.filter((lot) => lot.tax_free));
  const waiting = holding.lots.filter((lot) => !lot.tax_free);
  const nextDate = waiting.map((lot) => lot.tax_free_from).sort()[0];
  const next = nextDate
    ? t('pages.investmentTax.nextPart', {
        amount: money(worth(waiting.filter((lot) => lot.tax_free_from === nextDate))),
        date: day(nextDate),
      })
    : t('pages.investmentTax.allTaxFree');
  const purchases = `tax-purchases-${holding.key}`;

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? purchases : undefined}
        onClick={onToggle}
        className={cn(
          COLUMNS,
          'min-h-[4.125rem] w-full items-center border-b border-border text-left text-[0.9375rem] transition-colors hover:bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-14',
        )}
      >
        <span className="min-w-0">
          <span className="block truncate font-medium">{holding.ticker}</span>
          <SensitiveValue className="text-[0.8125rem] text-muted-foreground sm:hidden">
            {nextDate ? t('pages.investmentTax.nextOnPhone', { part: next }) : next}
          </SensitiveValue>
        </span>
        <SensitiveValue className={cn('text-right', free >= 0.5 ? 'text-success' : 'text-muted-foreground')}>{money(free)}</SensitiveValue>
        <SensitiveValue className="hidden text-right text-muted-foreground sm:block">{next}</SensitiveValue>
        <ChevronDown
          className={cn('hidden h-4 w-4 justify-self-end text-muted-foreground transition-transform sm:block', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>
      {open && <Purchases id={purchases} holding={holding} />}
    </li>
  );
}

/** With monthly or weekly buying the list gets long, so it starts with this many. */
const FIRST_PURCHASES = 12;

function Purchases({ id, holding }: { id: string; holding: TaxHolding }) {
  const { t, formatDate } = useUser();
  const [all, setAll] = useState(false);
  const day = (date: string) => formatDate(localDay(date));
  const lots = all ? holding.lots : holding.lots.slice(0, FIRST_PURCHASES);
  return (
    <div id={id} className="border-b border-border py-1.5">
      <ul aria-label={t('pages.investmentTax.purchasesOf', { ticker: holding.ticker })}>
        {lots.map((lot, index) => (
          <li key={`${lot.bought_on}-${index}`} className={cn(COLUMNS, 'min-h-10 items-center py-1.5 text-sm text-muted-foreground sm:py-0')}>
            <span className="pl-4">
              {day(lot.bought_on)}
              <span className={cn('block text-[0.8125rem] sm:hidden', lot.tax_free && 'text-success')}>
                {lot.tax_free ? t('pages.investmentTax.taxFree') : t('pages.investmentTax.taxFreeFrom', { date: day(lot.tax_free_from) })}
              </span>
            </span>
            <SensitiveValue className="text-right">{money(lot.quantity * holding.price)}</SensitiveValue>
            <span className={cn('hidden text-right sm:block', lot.tax_free && 'text-success')}>
              {lot.tax_free ? t('pages.investmentTax.taxFree') : day(lot.tax_free_from)}
            </span>
          </li>
        ))}
      </ul>
      {!all && holding.lots.length > FIRST_PURCHASES && (
        <Button variant="ghost" size="sm" className="ml-0.5 font-normal text-muted-foreground" onClick={() => setAll(true)}>
          {t('pages.investmentTax.showAll', { count: holding.lots.length })}
        </Button>
      )}
    </div>
  );
}

function TaxSkeleton() {
  return (
    <div className="grid gap-x-[4.5rem] gap-y-9 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)]" aria-busy="true">
      <Skeleton className="h-44 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
