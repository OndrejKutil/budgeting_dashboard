import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { recurringApi, transactionsApi } from '@/lib/api/endpoints';
import type { RecurringNotification, RecurringSuggestion } from '@/lib/api/types';
import { getErrorMessage } from '@/lib/api/client';
import { invalidateTransactionData } from '@/lib/query-invalidation';
import { toast } from '@/hooks/use-toast';
import { useUser } from '@/contexts/user-context';
import { TRANSACTIONS_PATH } from '@/components/layout/nav-config';

export const RECURRING_NOTIFICATIONS_KEY = ['recurring-notifications'] as const;

/** Location state that asks TransactionsPage to open its edit dialog on a given transaction. */
export interface OpenEditState {
  editTransaction?: RecurringNotification['transaction'];
  /** Dismiss this auto-post notification once the edit is saved. */
  ackPostingId?: string;
}

interface Feed {
  notifications: RecurringNotification[];
  /** Occurrences matching couldn't decide on: the user picks the transaction. */
  suggestions: RecurringSuggestion[];
}

/**
 * The recurring notification feed: transactions the daily job posted from auto_post templates,
 * transactions matching linked to a template, and occurrences matching needs the user to decide
 * on. Actions: edit (opens the normal transaction dialog), delete (removes the transaction, which
 * cascades the notification away), dismiss (keep it), unlink (undo a match) and pick (link a
 * suggested transaction). Unhandled notifications expire on the backend after 7 days.
 *
 * Reading the feed is also what runs matching (backend, feature flag recurring_matching); every
 * transaction write invalidates this key, so a new transaction is matched straight away.
 */
export function useRecurringNotifications() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { t } = useUser();

  const query = useQuery({
    queryKey: RECURRING_NOTIFICATIONS_KEY,
    queryFn: async (): Promise<Feed> => {
      const res = await recurringApi.getNotifications();
      // Matching moved some templates on: the list, its due count and the budget are stale.
      if (res.matched_now) {
        queryClient.invalidateQueries({ queryKey: ['recurring'] });
        queryClient.invalidateQueries({ queryKey: ['budget'], refetchType: 'none' });
      }
      return { notifications: res.data, suggestions: res.suggestions ?? [] };
    },
    staleTime: 5 * 60 * 1000,
  });

  const removeFromCache = (postingId: string) =>
    queryClient.setQueryData<Feed>(RECURRING_NOTIFICATIONS_KEY, (prev) =>
      prev && { ...prev, notifications: prev.notifications.filter((n) => n.posting_id !== postingId) },
    );

  const onError = (fallback: string) => (err: unknown) => {
    queryClient.invalidateQueries({ queryKey: RECURRING_NOTIFICATIONS_KEY });
    toast({ title: t('common.error'), description: getErrorMessage(err, fallback), variant: 'destructive' });
  };

  const dismiss = useMutation({
    mutationFn: (postingId: string) => recurringApi.ackNotification(postingId),
    onMutate: removeFromCache,
    onError: onError(t('pages.recurring.notifications.dismissFailed')),
  });

  const dismissAll = useMutation({
    mutationFn: () => recurringApi.ackAllNotifications(),
    onMutate: () => queryClient.setQueryData<Feed>(RECURRING_NOTIFICATIONS_KEY, (prev) => prev && { ...prev, notifications: [] }),
    onError: onError(t('pages.recurring.notifications.dismissFailed')),
  });

  const remove = useMutation({
    mutationFn: (n: RecurringNotification) => transactionsApi.delete(n.transaction_id),
    onMutate: (n) => removeFromCache(n.posting_id),
    onSuccess: () => {
      invalidateTransactionData(queryClient);
      toast({ title: t('pages.recurring.notifications.deleted') });
    },
    onError: onError(t('pages.transactions.deleteFailed')),
  });

  const afterLinkChange = () => {
    queryClient.invalidateQueries({ queryKey: ['recurring'] });
    queryClient.invalidateQueries({ queryKey: ['budget'], refetchType: 'none' });
  };

  const unlink = useMutation({
    mutationFn: (n: RecurringNotification) => recurringApi.unlink(n.posting_id),
    onMutate: (n) => removeFromCache(n.posting_id),
    onSuccess: () => {
      afterLinkChange();
      toast({ title: t('pages.recurring.matching.unlinked') });
    },
    onError: onError(t('pages.recurring.matching.unlinkFailed')),
  });

  const pick = useMutation({
    mutationFn: ({ recurringId, transactionId }: { recurringId: string; transactionId: string }) =>
      recurringApi.link(recurringId, transactionId),
    onMutate: ({ recurringId }) =>
      queryClient.setQueryData<Feed>(RECURRING_NOTIFICATIONS_KEY, (prev) =>
        prev && { ...prev, suggestions: prev.suggestions.filter((s) => s.recurring_id !== recurringId) },
      ),
    onSuccess: () => {
      afterLinkChange();
      // The next occurrence may already have a match waiting.
      queryClient.invalidateQueries({ queryKey: RECURRING_NOTIFICATIONS_KEY });
      toast({ title: t('pages.recurring.matching.linked') });
    },
    onError: onError(t('pages.recurring.matching.linkFailed')),
  });

  const edit = useCallback(
    (n: RecurringNotification) => {
      const state: OpenEditState = { editTransaction: n.transaction, ackPostingId: n.posting_id };
      navigate(TRANSACTIONS_PATH, { state });
    },
    [navigate],
  );

  return {
    notifications: query.data?.notifications ?? [],
    suggestions: query.data?.suggestions ?? [],
    isLoading: query.isLoading,
    dismiss: dismiss.mutate,
    dismissAll: dismissAll.mutate,
    remove: remove.mutate,
    unlink: unlink.mutate,
    pick: pick.mutate,
    edit,
  };
}
