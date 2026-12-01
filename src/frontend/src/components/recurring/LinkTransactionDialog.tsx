import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ToastAction } from '@/components/ui/toast';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { accountsApi, categoriesApi, recurringApi } from '@/lib/api/endpoints';
import type { Recurring, RecurringCandidate } from '@/lib/api/types';
import { getErrorMessage } from '@/lib/api/client';
import { formatMoney } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { toast } from '@/hooks/use-toast';
import { RECURRING_NOTIFICATIONS_KEY } from '@/hooks/use-recurring-notifications';
import { useUser } from '@/contexts/user-context';

interface Props {
  template: Recurring | null;
  /** The template's label (notes, or category name). */
  name: string;
  onOpenChange: (open: boolean) => void;
}

/**
 * "Link a transaction": the user picks which existing transaction is this template's current
 * occurrence. Lists unlinked transactions going the same way around the occurrence, best match
 * first, with what each one matched on. Linking moves the template on to its next occurrence and,
 * when the template has no keyword yet, offers one taken from the transaction's notes.
 */
export function LinkTransactionDialog({ template, name, onOpenChange }: Props) {
  const { t, formatDate, currency: userCurrency } = useUser();
  const queryClient = useQueryClient();
  const open = template !== null;
  const id = template?.recurring_id_pk ?? '';

  const candidates = useQuery({
    queryKey: ['recurring-candidates', id],
    queryFn: () => recurringApi.getCandidates(id),
    enabled: open,
    staleTime: 0,
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: async () => (await accountsApi.getAll()).data || [],
    enabled: open,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await categoriesApi.getAll()).data || [],
    enabled: open,
  });

  const saveKeyword = useMutation({
    mutationFn: (keyword: string) => recurringApi.toggle(id, { match_keyword: keyword }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['recurring'] });
      toast({ title: t('pages.recurring.matching.keywordSaved') });
    },
    onError: (err) => toast({ title: t('common.error'), description: getErrorMessage(err, t('pages.recurring.updateFailed')), variant: 'destructive' }),
  });

  const link = useMutation({
    mutationFn: (transactionId: string) => recurringApi.link(id, transactionId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['recurring'] });
      queryClient.invalidateQueries({ queryKey: RECURRING_NOTIFICATIONS_KEY });
      queryClient.invalidateQueries({ queryKey: ['budget'], refetchType: 'none' });
      onOpenChange(false);
      const keyword = res.suggested_keyword;
      toast({
        title: t('pages.recurring.matching.linked'),
        description: keyword ? t('pages.recurring.matching.useKeyword', { name, keyword }) : undefined,
        action: keyword ? (
          <ToastAction altText={t('pages.recurring.matching.useKeywordAction')} onClick={() => saveKeyword.mutate(keyword)}>
            {t('pages.recurring.matching.useKeywordAction')}
          </ToastAction>
        ) : undefined,
      });
    },
    onError: (err) => toast({ title: t('common.error'), description: getErrorMessage(err, t('pages.recurring.matching.linkFailed')), variant: 'destructive' }),
  });

  const day = (s: string) => formatDate(new Date(`${s}T12:00:00`), { day: 'numeric', month: 'short' });
  const res = candidates.data;

  const signals = (c: RecurringCandidate) => [
    c.category_match && t('pages.recurring.matching.signalCategory'),
    c.keyword_match && t('pages.recurring.matching.signalKeyword'),
    c.amount_match && t('pages.recurring.matching.signalAmount'),
    c.account_match && t('pages.recurring.matching.signalAccount'),
  ].filter(Boolean).join(' · ');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('pages.recurring.matching.linkTitle', { name })}</DialogTitle>
          {res && (
            <DialogDescription>
              {t('pages.recurring.matching.linkDescription', { start: day(res.window_start), end: day(res.window_end) })}
            </DialogDescription>
          )}
        </DialogHeader>

        {candidates.isLoading ? (
          <div className="space-y-2 py-2" aria-busy="true">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-12 w-full" />)}
          </div>
        ) : candidates.error ? (
          <div role="alert" className="flex items-center gap-2 py-4 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            {getErrorMessage(candidates.error, t('pages.recurring.matching.candidatesFailed'))}
          </div>
        ) : !res || res.data.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">{t('pages.recurring.matching.noCandidates')}</p>
        ) : (
          <ul className="max-h-[22rem] overflow-y-auto">
            {res.data.map((c) => {
              const tx = c.transaction;
              const account = accounts.find(a => a.accounts_id_pk === tx.account_id_fk);
              const category = categories.find(cat => cat.categories_id_pk === tx.category_id_fk)?.category_name;
              const amount = Number(tx.amount);
              const title = tx.notes || category || '—';
              const busy = link.isPending && link.variables === tx.id_pk;
              return (
                <li key={tx.id_pk}>
                  <button
                    type="button"
                    disabled={link.isPending || !tx.id_pk}
                    onClick={() => tx.id_pk && link.mutate(tx.id_pk)}
                    className="flex w-full items-center gap-3 border-b border-border px-1 py-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[0.9375rem]">{title}</div>
                      <div className="truncate text-[0.8125rem] text-muted-foreground">
                        {[day(tx.date), tx.notes ? category : null, account?.account_name].filter(Boolean).join(' · ')}
                      </div>
                      {c.score > 0 && (
                        <div className="truncate text-[0.75rem] text-primary">{signals(c)}</div>
                      )}
                    </div>
                    <div className={cn('whitespace-nowrap tabular-nums', amount > 0 && 'text-success')}>
                      <SensitiveValue>{`${amount > 0 ? '+' : ''}${formatMoney(amount, account?.currency || userCurrency)}`}</SensitiveValue>
                    </div>
                    {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex justify-end pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
