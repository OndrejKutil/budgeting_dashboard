import { useMemo } from 'react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData } from '@/lib/api/types';
import { portfolioCrash, weightsOf } from '@/lib/investments/indexes';
import { useIndexHistory } from './use-index-history';
import { useScenarioFormat } from './use-scenario-format';

/** What the person would lose if the indexes their holdings move like fell as in past crashes. */
export function CrashTest({ data }: { data: InvestmentsData }) {
  const { t } = useUser();
  const { amount, symbol } = useScenarioFormat(data.currency);
  const { data: history, isLoading, error, refetch, isFetching } = useIndexHistory(data.currency);
  const weights = useMemo(() => weightsOf(data.holdings), [data.holdings]);

  return (
    <section>
      <h2 className="text-lg font-medium">{t('pages.investmentScenarios.crashTitle')}</h2>
      {isLoading && <Skeleton className="mt-4 h-16 w-full" />}
      {error && (
        <QueryErrorState
          title={t('pages.investmentScenarios.historyFailed')}
          error={error}
          fallback={t('pages.investmentScenarios.historyFailedHint')}
          onRetry={() => refetch()}
          retrying={isFetching}
          className="min-h-[12rem]"
        />
      )}
      {history && (
        <dl className="mt-1.5 grid sm:mt-4 sm:grid-cols-3 sm:gap-x-10">
          {history.crashes.map((crash) => {
            const fall = portfolioCrash(weights, crash);
            return (
              <div
                key={crash.key}
                className="flex min-h-[2.875rem] items-center justify-between gap-3 border-b border-border sm:min-h-0 sm:flex-col-reverse sm:items-start sm:justify-end sm:gap-0.5 sm:border-b-0"
              >
                <dt className="text-sm text-muted-foreground">{t(`pages.investmentScenarios.crash${crash.key}`)}</dt>
                <dd className="whitespace-nowrap text-[0.9375rem] sm:text-[2.125rem] sm:font-light sm:leading-tight sm:tracking-[-0.03em]">
                  {fall !== null ? (
                    <SensitiveValue>
                      {amount(-Math.round(fall * data.total_value))}{' '}
                      <span className="text-muted-foreground sm:text-[1.0625rem] sm:tracking-normal">{symbol}</span>
                    </SensitiveValue>
                  ) : (
                    <span className="text-sm tracking-normal text-muted-foreground">{t('pages.investmentScenarios.noPrices')}</span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
