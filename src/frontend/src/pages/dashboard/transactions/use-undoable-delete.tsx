import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ToastAction } from '@/components/ui/toast';
import { toast } from '@/hooks/use-toast';
import { transactionsApi } from '@/lib/api/endpoints';
import { getErrorMessage } from '@/lib/api/client';
import { invalidateTransactionData } from '@/lib/query-invalidation';
import { useUser } from '@/contexts/user-context';

/** How long a deleted row can still be brought back. */
export const UNDO_WINDOW_MS = 6000;

/**
 * Delete with Undo instead of a confirmation dialog.
 *
 * The delete is *delayed*, not reversed: the row is hidden at once and the DELETE request goes
 * out when the undo window closes. Undo just cancels it, so nothing about the row (its id, tags,
 * recurring links) changes -- recreating a deleted row would lose all of that.
 *
 * Deletes made while others are still waiting join them: one shared toast ("3 transactions
 * deleted") whose Undo restores all of them, and the window restarts. The toaster shows one toast
 * at a time, so per-row toasts would silently replace each other's Undo buttons.
 *
 * The pending deletes are sent right away when the page is hidden or closed (keepalive, so the
 * request survives the tab going away) and when the page unmounts (navigating elsewhere in the
 * app), so leaving within the window never loses a delete.
 */
export function useUndoableDelete() {
  const { t } = useUser();
  const queryClient = useQueryClient();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const pending = useRef<Set<string>>(new Set());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastRef = useRef<ReturnType<typeof toast> | null>(null);

  const restore = useCallback((ids: string[]) => {
    setHidden((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.delete(id));
      return next;
    });
  }, []);

  /** Send every pending delete now. */
  const commit = useCallback((options: { keepalive?: boolean } = {}) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const ids = [...pending.current];
    pending.current.clear();
    if (ids.length === 0) return;
    Promise.allSettled(ids.map((id) => transactionsApi.delete(id, options))).then((results) => {
      const failed = ids.filter((_, i) => results[i].status === 'rejected');
      invalidateTransactionData(queryClient);
      // Hidden rows are gone from the server now; dropping them from the set after the refetch
      // was triggered keeps them from flashing back in the meantime.
      restore(ids.filter((id) => !failed.includes(id)));
      if (failed.length > 0) {
        restore(failed);
        const reason = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason;
        toast({
          title: t('pages.transactions.deleteFailed'),
          description: getErrorMessage(reason, t('common.unknownError')),
          variant: 'destructive',
        });
      }
    });
  }, [queryClient, restore, t]);

  const undo = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const ids = [...pending.current];
    pending.current.clear();
    restore(ids);
    toastRef.current?.dismiss();
  }, [restore]);

  const remove = useCallback((id: string) => {
    pending.current.add(id);
    setHidden((prev) => new Set(prev).add(id));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(), UNDO_WINDOW_MS);

    const count = pending.current.size;
    const props = {
      title: count === 1 ? t('pages.transactions.deleted') : t('pages.transactions.deletedMany', { count }),
      duration: UNDO_WINDOW_MS,
      action: (
        <ToastAction altText={t('pages.transactions.undoDelete')} onClick={undo}>
          {t('pages.transactions.undo')}
        </ToastAction>
      ),
    };
    toastRef.current = toast(props);
  }, [commit, t, undo]);

  // Leaving the page (tab closed, app backgrounded, or another route) sends what's pending.
  useEffect(() => {
    const flush = () => commit({ keepalive: true });
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, [commit]);

  return { remove, hidden };
}
