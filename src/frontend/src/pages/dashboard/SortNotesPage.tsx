import { memo, useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Store } from 'lucide-react';

import { TRANSACTIONS_PATH } from '@/components/layout/nav-config';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import { getErrorMessage } from '@/lib/api/client';
import { merchantsApi } from '@/lib/api/endpoints';
import type { NoteSuggestion } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { invalidateTransactionData } from '@/lib/query-invalidation';
import { postponeSortingNotes } from '@/lib/sort-notes-later';
import { OLD_NOTES_KEY, toNoteRow, withMerchant, type NoteRow } from './merchants/helpers';
import { pluralKey } from './statement-import/helpers';

const COLUMNS = 'md:grid md:grid-cols-[minmax(0,36fr)_minmax(0,26fr)_minmax(0,26fr)_minmax(0,12fr)] md:items-center md:gap-x-6';

const SuggestionRow = memo(function SuggestionRow({
  row,
  index,
  onChange,
}: {
  row: NoteRow;
  index: number;
  onChange: (index: number, change: (row: NoteRow) => NoteRow) => void;
}) {
  const { t, formatNumber } = useUser();
  return (
    // content-visibility: rows off screen are not laid out, so a list of thousands still scrolls.
    <li
      className={`${COLUMNS} border-b border-border py-3 [contain-intrinsic-size:auto_3.5rem] [content-visibility:auto] md:py-1.5`}
    >
      <div className="flex min-w-0 items-center gap-3.5">
        <Checkbox
          checked={row.ticked}
          disabled={!row.merchant.trim()}
          onCheckedChange={(ticked) => onChange(index, (current) => ({ ...current, ticked: ticked === true }))}
          aria-label={t('pages.merchants.changeNote', { note: row.note })}
          className="h-[1.375rem] w-[1.375rem] rounded-[0.375rem] border-foreground/50 data-[state=checked]:border-primary"
        />
        <span className="min-w-0 flex-1 break-words text-sm text-muted-foreground">{row.note}</span>
        <span className="text-sm tabular-nums text-muted-foreground md:hidden">{formatNumber(row.count)}×</span>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-x-5 pl-9 md:contents">
        <Input
          value={row.merchant}
          onChange={(event) => onChange(index, (current) => withMerchant(current, event.target.value))}
          placeholder={t('pages.merchants.noMerchant')}
          aria-label={t('pages.merchants.merchantFor', { note: row.note })}
          maxLength={200}
          autoComplete="off"
        />
        <Input
          value={row.newNote}
          onChange={(event) => onChange(index, (current) => ({ ...current, newNote: event.target.value }))}
          placeholder={t('pages.merchants.noNote')}
          aria-label={t('pages.merchants.noteFor', { note: row.note })}
          autoComplete="off"
        />
      </div>
      <span className="hidden text-right text-[0.9375rem] tabular-nums md:block">{formatNumber(row.count)}</span>
    </li>
  );
});

function PageHeader({ children }: { children?: React.ReactNode }) {
  const { t } = useUser();
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
        <h1 className="text-2xl font-medium tracking-tight text-foreground sm:text-[1.625rem]">
          {t('pages.merchants.sortTitle')}
        </h1>
        <span className="text-sm text-muted-foreground">{t('pages.merchants.sortSubtitle')}</span>
      </div>
      {children}
    </header>
  );
}

function SortNotesForm({ suggestions }: { suggestions: NoteSuggestion[] }) {
  const { t, locale, formatNumber } = useUser();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [rows, setRows] = useState(() => suggestions.map(toNoteRow));
  const changes = rows.filter((row) => row.ticked);

  const changeRow = useCallback((index: number, change: (row: NoteRow) => NoteRow) => {
    setRows((current) => current.map((row, i) => (i === index ? change(row) : row)));
  }, []);

  const save = useMutation({
    mutationFn: () => merchantsApi.sortOldNotes(changes.map((row) => ({
      note: row.note,
      merchant: row.merchant.trim(),
      new_note: row.newNote.trim() || null,
    }))),
    onSuccess: () => {
      // What was left unticked was left on purpose, so the link doesn't come back for it.
      postponeSortingNotes(rows.filter((row) => !row.ticked && row.merchant.trim()).length);
      invalidateTransactionData(queryClient);
      notify.success(t('pages.merchants.sortSaved'));
      navigate(TRANSACTIONS_PATH);
    },
    onError: (error) => notify.error(getErrorMessage(error, t('pages.merchants.sortFailed'))),
  });

  return (
    <div className="space-y-8">
      <PageHeader>
        <div className="flex gap-2.5">
          <Button
            type="button"
            variant="outline"
            className="h-11 px-[1.125rem]"
            onClick={() => {
              postponeSortingNotes(suggestions.filter((suggestion) => suggestion.merchant).length);
              navigate(TRANSACTIONS_PATH);
            }}
          >
            {t('pages.merchants.later')}
          </Button>
          <Button
            type="button"
            className="h-11 px-[1.125rem]"
            disabled={changes.length === 0 || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {t(pluralKey(locale, changes.length, 'pages.merchants.save'), { count: formatNumber(changes.length) })}
          </Button>
        </div>
      </PageHeader>

      <p className="max-w-[42.5rem] text-[0.9375rem] leading-relaxed text-muted-foreground">{t('pages.merchants.sortIntro')}</p>

      <div>
        <div
          aria-hidden="true"
          className={`${COLUMNS} hidden border-b border-foreground/20 pb-2.5 text-[0.8125rem] text-muted-foreground`}
        >
          <span>{t('pages.merchants.yourNoteToday')}</span>
          <span>{t('pages.transactions.merchant')}</span>
          <span>{t('pages.merchants.note')}</span>
          <span className="text-right">{t('pages.transactions.title')}</span>
        </div>
        <ul aria-label={t('pages.merchants.sortTitle')}>
          {rows.map((row, index) => (
            <SuggestionRow key={row.note} row={row} index={index} onChange={changeRow} />
          ))}
        </ul>
      </div>
    </div>
  );
}

/** /dashboard/merchants/sort: what old notes would become, edited and saved in one go. */
export default function SortNotesPage() {
  const { t } = useUser();
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: OLD_NOTES_KEY,
    queryFn: merchantsApi.getOldNotes,
  });

  if (data && data.length > 0) return <SortNotesForm suggestions={data} />;

  return (
    <div className="space-y-8">
      <PageHeader />
      {isLoading ? (
        <div aria-hidden="true">
          <Skeleton className="h-12 w-full max-w-[42.5rem]" />
          <div className="mt-8 border-t border-border">
            {[...Array(6)].map((_, i) => (
              <div key={i} className={`${COLUMNS} space-y-3 border-b border-border py-4 md:space-y-0`}>
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-5 w-32" />
                <Skeleton className="ml-auto hidden h-5 w-8 md:block" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <QueryErrorState
          variant="page"
          title={t('pages.merchants.sortLoadFailed')}
          error={error}
          fallback={t('common.unknownError')}
          onRetry={() => refetch()}
          retrying={isFetching}
        />
      ) : (
        <EmptyState
          icon={<Store className="h-8 w-8 text-muted-foreground" />}
          title={t('pages.merchants.sortEmptyTitle')}
          description={t('pages.merchants.sortEmptyDescription')}
        />
      )}
    </div>
  );
}
