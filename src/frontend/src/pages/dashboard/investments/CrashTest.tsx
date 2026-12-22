import { useMemo } from 'react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useUser } from '@/contexts/user-context';
import type { InvestmentsData } from '@/lib/api/types';
import { portfolioCrash, weightsOf } from '@/lib/investments/indexes';
import { useIndexHistory } from './use-index-history';
import { useScenarioFormat } from './use-scenario-format';

/** What the person's holdings would be worth if the indexes they move like fell as in past crashes. */
export function CrashTest({ data }: { data: InvestmentsData }) {
  const { t } = useUser();
  const { money, percent, duration } = useScenarioFormat(data.currency);
  const { data: history, isLoading, error, refetch, isFetching } = useIndexHistory(data.currency);
  const weights = useMemo(() => weightsOf(data.holdings), [data.holdings]);

  const rows = (history?.crashes ?? []).map((crash) => {
    const result = portfolioCrash(weights, crash);
    const lost = result ? result.fall * data.total_value : 0;
    const back = !result || result.fall === 0 ? '–'
      : result.monthsToRecover === null ? t('pages.investmentScenarios.notYet') : duration(result.monthsToRecover);
    return {
      key: crash.key,
      name: t(`pages.investmentScenarios.crash${crash.key}`),
      detail: crash.key === '2008' && data.currency !== 'USD' ? t('pages.investmentScenarios.inDollars') : null,
      fall: result ? percent(-result.fall).replace('-', '−') : null,
      have: money(data.total_value - lost),
      lose: money(-Math.round(lost)),
      back,
    };
  });

  return (
    <section>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-foreground/30 pb-2.5">
        <h2 className="text-lg font-medium">{t('pages.investmentScenarios.crashTitle')}</h2>
        <span className="text-[0.8125rem] text-muted-foreground">{t('pages.investmentScenarios.crashHint')}</span>
      </div>

      {isLoading && <Skeleton className="mt-4 h-40 w-full" />}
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
        <>
          <ul className="md:hidden">
            {rows.map((row) => (
              <li key={row.key} className="border-b border-border py-3 text-sm">
                <div className="flex justify-between gap-3 text-[0.9375rem]">
                  <span>
                    {row.name}
                    {row.detail && <small className="ml-2 text-[0.8125rem] text-muted-foreground">{row.detail}</small>}
                  </span>
                  <span className="tabular-nums">{row.fall}</span>
                </div>
                {row.fall === null ? (
                  <p className="mt-1 text-muted-foreground">{t('pages.investmentScenarios.noPrices')}</p>
                ) : (
                  <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-y-1 tabular-nums">
                    <dt className="text-muted-foreground">{t('pages.investmentScenarios.youWouldHave')}</dt>
                    <dd className="text-right"><SensitiveValue>{row.have}</SensitiveValue></dd>
                    <dt className="text-muted-foreground">{t('pages.investmentScenarios.youWouldLose')}</dt>
                    <dd className="text-right text-destructive"><SensitiveValue>{row.lose}</SensitiveValue></dd>
                    <dt className="text-muted-foreground">{t('pages.investmentScenarios.backToEven')}</dt>
                    <dd className="text-right text-muted-foreground">{row.back}</dd>
                  </dl>
                )}
              </li>
            ))}
          </ul>
          <div className="hidden pt-3 md:block">
            <Table aria-label={t('pages.investmentScenarios.crashTitle')}>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[30%]">{t('pages.investmentScenarios.crash')}</TableHead>
                  <TableHead className="w-[14%]">{t('pages.investmentScenarios.fall')}</TableHead>
                  <TableHead className="w-[20%]">{t('pages.investmentScenarios.youWouldHave')}</TableHead>
                  <TableHead className="w-[20%]">{t('pages.investmentScenarios.youWouldLose')}</TableHead>
                  <TableHead className="text-right">{t('pages.investmentScenarios.backToEven')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="text-[0.9375rem]">
                      {row.name}
                      {row.detail && <small className="ml-2 text-[0.8125rem] text-muted-foreground">{row.detail}</small>}
                    </TableCell>
                    {row.fall === null ? (
                      <TableCell colSpan={4} className="text-muted-foreground">{t('pages.investmentScenarios.noPrices')}</TableCell>
                    ) : (
                      <>
                        <TableCell>{row.fall}</TableCell>
                        <TableCell><SensitiveValue>{row.have}</SensitiveValue></TableCell>
                        <TableCell className="text-destructive"><SensitiveValue>{row.lose}</SensitiveValue></TableCell>
                        <TableCell className="text-right text-muted-foreground">{row.back}</TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="mt-4 max-w-[47.5rem] text-[0.8125rem] leading-relaxed text-muted-foreground">
            {t('pages.investmentScenarios.crashNote', { currency: data.currency })}
          </p>
        </>
      )}
    </section>
  );
}
