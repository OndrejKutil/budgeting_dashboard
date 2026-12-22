import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { History, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { ListSkeleton } from '@/components/skeletons';
import { ImportsBackLink } from '@/components/import/ImportNav';
import { IMPORT_PATH } from '@/components/layout/nav-config';
import { useUser } from '@/contexts/user-context';
import { accountsApi, importsApi } from '@/lib/api/endpoints';
import type { ImportBatchData } from '@/lib/api/types';
import { UndoImportDialog } from './statement-import/UndoImportDialog';
import { pluralKey } from '@/lib/i18n/plural';

/**
 * /dashboard/import/history: every finished import (bank file, screenshot, AI app), newest
 * first, each with Undo. The back link returns to the page that opened this one.
 */
export default function ImportsHistoryPage() {
  const { t, locale, formatDate, formatNumber } = useUser();
  const [undoing, setUndoing] = useState<ImportBatchData | null>(null);

  const { data: imports = [], isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['imports'],
    queryFn: async () => (await importsApi.list()).data ?? [],
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: async () => (await accountsApi.getAll()).data || [],
  });

  const accountName = (id: string | null) =>
    id === null
      ? t('pages.imports.severalAccounts')
      : (accounts.find((a) => a.accounts_id_pk === id)?.account_name ?? t('common.unknown'));

  const sourceLabel = (batch: ImportBatchData) => {
    if (batch.source === 'ai') {
      return batch.source_name ? t('pages.imports.sourceAiNamed', { name: batch.source_name }) : t('pages.imports.sourceAi');
    }
    return batch.source === 'screenshot' ? t('pages.imports.sourceScreenshot') : t('pages.imports.sourceFile');
  };

  return (
    <div>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <ImportsBackLink />
          <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">{t('pages.imports.historyTitle')}</h1>
          <p className="mt-1 max-w-[65ch] text-[0.8125rem] text-muted-foreground">{t('pages.imports.historyDescription')}</p>
        </div>
        <Button asChild className="h-10 px-5">
          <Link to={IMPORT_PATH}>{t('pages.imports.newImport')}</Link>
        </Button>
      </header>

      {isLoading ? (
        <ListSkeleton />
      ) : error ? (
        <QueryErrorState title={t('pages.imports.loadFailed')} error={error} fallback={t('common.unknownError')} onRetry={() => refetch()} retrying={isFetching} />
      ) : imports.length === 0 ? (
        <EmptyState
          icon={<History className="h-8 w-8 text-muted-foreground" />}
          title={t('pages.imports.emptyTitle')}
          description={t('pages.imports.emptyDescription')}
        />
      ) : (
        <>
          <ul className="mt-8 border-t border-border">
            {imports.map((batch) => (
              <li
                key={batch.import_batch_id_pk}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-border py-3.5"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.9375rem]">
                    <span className="truncate">{accountName(batch.account_id_fk)}</span>
                    <span
                      className={
                        batch.source === 'ai'
                          ? 'rounded-full bg-primary/15 px-2.5 py-0.5 text-xs text-foreground'
                          : 'rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground'
                      }
                    >
                      {sourceLabel(batch)}
                    </span>
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                    {t(pluralKey(locale, batch.row_count, 'pages.statementImport.pastRows'), { count: formatNumber(batch.row_count) })}
                    {batch.date_from && batch.date_to && (
                      <>
                        {' · '}
                        {formatDate(batch.date_from, { dateStyle: 'medium' })} – {formatDate(batch.date_to, { dateStyle: 'medium' })}
                      </>
                    )}
                    {batch.created_at && (
                      <>
                        {' · '}
                        {t('pages.statementImport.importedOn', { date: formatDate(batch.created_at, { dateStyle: 'medium' }) })}
                      </>
                    )}
                    {batch.source === 'file' && batch.file_name && <> · {batch.file_name}</>}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button asChild variant="ghost" className="h-9 px-3">
                    <Link to={`/dashboard/transactions?import=${batch.import_batch_id_pk}`}>{t('pages.statementImport.viewThem')}</Link>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-9 px-3 text-destructive hover:text-destructive"
                    onClick={() => setUndoing(batch)}
                  >
                    {t('pages.statementImport.undo')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-6 flex max-w-[75ch] gap-2.5 text-[0.8125rem] text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t('pages.imports.createdStay')}
          </p>
        </>
      )}

      <UndoImportDialog batch={undoing} onClose={() => setUndoing(null)} onUndone={() => setUndoing(null)} />
    </div>
  );
}
