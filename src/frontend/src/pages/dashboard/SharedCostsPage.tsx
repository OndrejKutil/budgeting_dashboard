import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Plus, QrCode, Users } from 'lucide-react';
import { FigureParts } from '@/components/data/FigureParts';
import { MetricGrid, type Metric } from '@/components/data/MetricGrid';
import { SHARED_COSTS_PATH } from '@/components/layout/nav-config';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { useUser } from '@/contexts/user-context';
import { sharedCostsApi } from '@/lib/api/endpoints';
import type { SharedBalance, SharedCurrencyTotal, SharedOverview, SharedPerson } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { AddOwedDialog } from './shared-costs/AddOwedDialog';
import { SHARED_OVERVIEW_KEY, debtParts, debtText, plainDate, shortDateOptions } from './shared-costs/helpers';
import { PersonAvatar } from './shared-costs/PersonAvatar';
import { RecordPaymentDialog } from './shared-costs/RecordPaymentDialog';
import { RequestPaymentDialog } from './shared-costs/RequestPaymentDialog';
import { SectionHeading } from './shared-costs/SectionHeading';
import { SharedCostsSkeleton } from './shared-costs/SharedCostsSkeleton';
import { pluralKey } from '@/lib/i18n/plural';

export default function SharedCostsPage() {
  const { t } = useUser();
  const [addOpen, setAddOpen] = useState(false);
  const [requesting, setRequesting] = useState<SharedBalance | null>(null);
  const [paying, setPaying] = useState<SharedBalance | null>(null);
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: SHARED_OVERVIEW_KEY,
    queryFn: sharedCostsApi.getOverview,
  });

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-x-3.5">
          <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">{t('pages.sharedCosts.title')}</h1>
          <p className="hidden text-sm text-muted-foreground sm:block">{t('pages.sharedCosts.subtitle')}</p>
        </div>
        <Button
          variant="outline"
          aria-label={t('pages.sharedCosts.addOwed')}
          className="h-11 w-11 shrink-0 px-0 sm:w-auto sm:px-[1.125rem]"
          onClick={() => setAddOpen(true)}
        >
          <Plus aria-hidden="true" />
          <span className="hidden sm:inline">{t('pages.sharedCosts.addOwed')}</span>
        </Button>
      </div>

      {data ? (
        data.people.length === 0 ? (
          <EmptyState
            icon={<Users className="h-8 w-8 text-muted-foreground" />}
            title={t('pages.sharedCosts.emptyTitle')}
            description={t('pages.sharedCosts.emptyDescription')}
          />
        ) : (
          <Overview data={data} onRequest={setRequesting} onPay={setPaying} />
        )
      ) : error ? (
        <QueryErrorState
          title={t('pages.sharedCosts.failedToLoad')}
          error={error}
          fallback={t('common.unknownError')}
          onRetry={() => refetch()}
          retrying={isFetching}
          variant="page"
        />
      ) : (
        <SharedCostsSkeleton />
      )}

      <AddOwedDialog open={addOpen} onOpenChange={setAddOpen} people={data?.people ?? []} />
      <RequestPaymentDialog balance={requesting} onClose={() => setRequesting(null)} />
      <RecordPaymentDialog balance={paying} onClose={() => setPaying(null)} />
    </div>
  );
}

interface OverviewProps {
  data: SharedOverview;
  onRequest: (balance: SharedBalance) => void;
  onPay: (balance: SharedBalance) => void;
}

function Overview({ data, onRequest, onPay }: OverviewProps) {
  const { t, locale, currency, formatDate, formatNumber } = useUser();
  const owedToMe = data.balances.filter((b) => b.direction === 'owed_to_me');
  const iOwe = data.balances.filter((b) => b.direction === 'i_owe');
  const totals: SharedCurrencyTotal[] = data.totals.length > 0
    ? data.totals
    : [{ currency, owed_to_me: 0, people_owing: 0, i_owe: 0, people_owed: 0, paid_back_recently: 0 }];
  const people = (count: number) => (
    <span className="hidden sm:inline">{t(pluralKey(locale, count, 'pages.sharedCosts.people'), { count: formatNumber(count) })}</span>
  );

  const metrics = (total: SharedCurrencyTotal): Metric[] => [
    {
      key: 'owed',
      label: t('pages.sharedCosts.youreOwed'),
      value: total.owed_to_me,
      parts: debtParts(total.owed_to_me, total.currency),
      tone: total.owed_to_me > 0 ? 'positive' : undefined,
      note: people(total.people_owing),
    },
    {
      key: 'owe',
      label: t('pages.sharedCosts.youOwe'),
      value: total.i_owe,
      parts: debtParts(total.i_owe, total.currency),
      tone: total.i_owe > 0 ? 'negative' : undefined,
      note: people(total.people_owed),
    },
    {
      key: 'back',
      label: t('pages.sharedCosts.paidBackRecently'),
      value: total.paid_back_recently,
      parts: debtParts(total.paid_back_recently, total.currency),
      note: t('pages.sharedCosts.notIncome'),
    },
  ];

  const sum = (pick: (total: SharedCurrencyTotal) => number) =>
    data.totals.filter((total) => pick(total) > 0).map((total) => debtText(pick(total), total.currency)).join(' · ');

  return (
    <>
      <div className="mt-7 space-y-5 sm:mt-10 sm:space-y-8">
        {totals.map((total) => (
          <MetricGrid
            key={total.currency}
            metrics={metrics(total)}
            size="lg"
            className="grid-cols-2 sm:grid-cols-3 [&>*:nth-child(3)]:hidden sm:[&>*:nth-child(3)]:block"
            formatAmount={(value) => debtText(value, total.currency)}
          />
        ))}
      </div>

      {owedToMe.length > 0 && (
        <section className="mt-2 sm:mt-9">
          <SectionHeading title={t('pages.sharedCosts.owesYou')} count={owedToMe.length} total={sum((x) => x.owed_to_me)} />
          <ul>
            {owedToMe.map((balance) => (
              <BalanceRow
                key={balance.person_id + balance.currency}
                balance={balance}
                action={
                  <Button variant="outline" className="h-11 w-full sm:w-[10.75rem]" onClick={() => onRequest(balance)}>
                    <QrCode aria-hidden="true" />
                    {t('pages.sharedCosts.requestPayment')}
                  </Button>
                }
              />
            ))}
          </ul>
        </section>
      )}

      {iOwe.length > 0 && (
        <section className="mt-8 sm:mt-12">
          <SectionHeading title={t('pages.sharedCosts.youOwe')} count={iOwe.length} total={sum((x) => x.i_owe)} />
          <ul>
            {iOwe.map((balance) => (
              <BalanceRow
                key={balance.person_id + balance.currency}
                balance={balance}
                action={
                  <Button variant="outline" className="h-11 w-full sm:w-[10.75rem]" onClick={() => onPay(balance)}>
                    <Check aria-hidden="true" />
                    {t('pages.sharedCosts.recordPayment')}
                  </Button>
                }
              />
            ))}
          </ul>
        </section>
      )}

      {data.settled.length > 0 && (
        <section className="mt-8 sm:mt-12">
          <SectionHeading title={t('pages.sharedCosts.settled')} count={data.settled.length} />
          <p className="pt-4 text-sm text-muted-foreground">
            <PeopleList people={data.settled} />.
            {data.last_settled_on && (
              <> {t('pages.sharedCosts.lastSettled', {
                date: formatDate(plainDate(data.last_settled_on), shortDateOptions(data.last_settled_on)),
              })}</>
            )}
          </p>
        </section>
      )}
    </>
  );
}

function BalanceRow({ balance, action }: { balance: SharedBalance; action: ReactNode }) {
  const { t, locale, formatDate, formatNumber } = useUser();
  const { direction, cost_count: count, oldest_date: oldest } = balance;
  const date = formatDate(plainDate(oldest), shortDateOptions(oldest));
  const what = direction === 'i_owe' && balance.label
    ? balance.label
    : t(pluralKey(locale, count, 'pages.sharedCosts.expenses'), { count: formatNumber(count) });

  return (
    <li className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 border-b border-border py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:gap-x-4 sm:py-[1.125rem]">
      <PersonAvatar name={balance.person_name} />
      <div className="min-w-0">
        <Link
          to={`${SHARED_COSTS_PATH}/${balance.person_id}`}
          // The whole row opens the person; the button sits above this layer.
          className="block truncate rounded-sm text-base font-medium decoration-foreground/40 underline-offset-4 after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {balance.person_name}
        </Link>
        <p className="truncate text-[0.8125rem] text-muted-foreground">
          {what}
          <span aria-hidden="true"> · </span>
          <span className="sm:hidden">{count > 1 ? t('pages.sharedCosts.oldestShort', { date }) : date}</span>
          <span className="hidden sm:inline">{t(count > 1 ? 'pages.sharedCosts.oldestFrom' : 'pages.sharedCosts.from', { date })}</span>
        </p>
      </div>
      <p className={cn('whitespace-nowrap text-[1.1875rem] tabular-nums', direction === 'i_owe' ? 'text-destructive' : 'text-success')}>
        <SensitiveValue>
          <FigureParts parts={debtParts(balance.open_amount, balance.currency)} currencyScale="0.74em" />
        </SensitiveValue>
      </p>
      <div className="relative z-10 col-span-3 sm:col-span-1">{action}</div>
    </li>
  );
}

/** "Jana, Martin and Eva", each name a link. */
function PeopleList({ people }: { people: SharedPerson[] }) {
  const { locale } = useUser();
  // British English for the list itself: no comma before "and".
  const format = new Intl.ListFormat(locale === 'en-US' ? 'en-GB' : locale, { type: 'conjunction' });
  let next = 0;
  return (
    <>
      {format.formatToParts(people.map((person) => person.person_name)).map((part, index) => {
        if (part.type === 'literal') return <Fragment key={index}>{part.value}</Fragment>;
        const person = people[next++];
        return (
          <Link
            key={person.person_id}
            to={`${SHARED_COSTS_PATH}/${person.person_id}`}
            className="rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {person.person_name}
          </Link>
        );
      })}
    </>
  );
}
