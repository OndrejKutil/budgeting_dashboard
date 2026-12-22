import { useQuery } from '@tanstack/react-query';
import { Check, Link2, Pencil, Trash2, Unlink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { accountsApi, categoriesApi } from '@/lib/api/endpoints';
import type { RecurringNotification, RecurringSuggestion, Transaction } from '@/lib/api/types';
import { formatMoney } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { useUser } from '@/contexts/user-context';
import { useRecurringNotifications } from '@/hooks/use-recurring-notifications';
import { transactionTitle } from '@/pages/dashboard/transactions/helpers';

interface AutoPostedListProps {
  /** Called after an action that leaves the current view (Edit navigates away). */
  onNavigate?: () => void;
  className?: string;
}

/**
 * The recurring review feed, shared by the top-bar bell and the Recurring page; renders nothing
 * when it's empty:
 * - questions first: occurrences matching couldn't decide on, each with its candidates to pick;
 * - transactions the daily job posted (Edit / Delete / Keep);
 * - transactions matching linked to a template (Unlink / Keep).
 */
export function AutoPostedList({ onNavigate, className }: AutoPostedListProps) {
  const { t, formatDate, currency: userCurrency } = useUser();
  const { notifications, suggestions, dismiss, remove, edit, unlink, pick } = useRecurringNotifications();
  const any = notifications.length + suggestions.length > 0;

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: async () => (await accountsApi.getAll()).data || [],
    enabled: any,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await categoriesApi.getAll()).data || [],
    enabled: any,
  });

  if (!any) return null;

  const describe = (tx: Transaction) => {
    const account = accounts.find((a) => a.accounts_id_pk === tx.account_id_fk);
    const category = categories.find((c) => c.categories_id_pk === tx.category_id_fk)?.category_name;
    const amount = Number(tx.amount);
    const title = transactionTitle(tx);
    return {
      title: title || category || '—',
      category: title ? category : null,
      account: account?.account_name,
      date: formatDate(new Date(`${tx.date}T12:00:00`), { day: 'numeric', month: 'short' }),
      money: `${amount > 0 ? '+' : ''}${formatMoney(amount, account?.currency || userCurrency)}`,
      positive: amount > 0,
    };
  };

  const iconButton = (label: string, title: string, onClick: () => void, icon: React.ReactNode, danger = false) => (
    <Button
      variant="ghost"
      size="icon"
      className={cn('h-9 w-9 text-muted-foreground', danger ? 'hover:text-destructive' : 'hover:text-foreground')}
      onClick={onClick}
      aria-label={label}
      title={title}
    >
      {icon}
    </Button>
  );

  const renderSuggestion = (s: RecurringSuggestion) => {
    const expected = formatMoney(Number(s.expected_amount), userCurrency);
    return (
      <li key={`s-${s.recurring_id}`} className="border-b border-border py-3 last:border-b-0">
        <div className="text-[0.9375rem]">{t('pages.recurring.matching.question', { name: s.template_name })}</div>
        <div className="text-[0.8125rem] text-muted-foreground">
          <SensitiveValue>{t('pages.recurring.matching.expected', { amount: expected })}</SensitiveValue>
        </div>
        <ul className="mt-2 space-y-1">
          {s.candidates.map((c) => {
            const d = describe(c.transaction);
            return (
              <li key={c.transaction.id_pk} className="flex items-center gap-3 rounded-md bg-muted/40 py-1.5 pl-3 pr-1.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[0.875rem]">{d.title}</div>
                  <div className="truncate text-[0.75rem] text-muted-foreground">
                    {[d.date, d.account].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <div className={cn('whitespace-nowrap text-[0.875rem] tabular-nums', d.positive && 'text-success')}>
                  <SensitiveValue>{d.money}</SensitiveValue>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0 px-2.5"
                  onClick={() => c.transaction.id_pk && pick({ recurringId: s.recurring_id, transactionId: c.transaction.id_pk })}
                  aria-label={`${t('pages.recurring.matching.thisOne')}: ${d.title}, ${d.date}`}
                >
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('pages.recurring.matching.thisOne')}
                </Button>
              </li>
            );
          })}
        </ul>
      </li>
    );
  };

  const renderItem = (n: RecurringNotification) => {
    const d = describe(n.transaction);
    const matched = n.source === 'matched';
    const details = [
      matched && n.template_name ? t('pages.recurring.matching.linkedTo', { name: n.template_name }) : d.category,
      d.account,
      d.date,
    ].filter(Boolean).join(' · ');

    return (
      <li key={n.posting_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 last:border-b-0">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[0.9375rem]">{d.title}</div>
          <div className="truncate text-[0.8125rem] text-muted-foreground">{details}</div>
        </div>
        <div className={cn('whitespace-nowrap tabular-nums', d.positive && 'text-success')}>
          <SensitiveValue>{d.money}</SensitiveValue>
        </div>
        <div className="flex items-center gap-1">
          {matched ? (
            iconButton(
              `${t('pages.recurring.matching.unlink')}: ${d.title}`,
              t('pages.recurring.matching.unlink'),
              () => unlink(n),
              <Unlink className="h-4 w-4" aria-hidden="true" />,
              true,
            )
          ) : (
            <>
              {iconButton(`${t('common.edit')}: ${d.title}`, t('common.edit'), () => { edit(n); onNavigate?.(); },
                <Pencil className="h-4 w-4" aria-hidden="true" />)}
              {iconButton(`${t('common.delete')}: ${d.title}`, t('common.delete'), () => remove(n),
                <Trash2 className="h-4 w-4" aria-hidden="true" />, true)}
            </>
          )}
          {iconButton(
            `${t('pages.recurring.notifications.keep')}: ${d.title}`,
            t('pages.recurring.notifications.keep'),
            () => dismiss(n.posting_id),
            <Check className="h-4 w-4" aria-hidden="true" />,
          )}
        </div>
      </li>
    );
  };

  return (
    <ul className={className}>
      {suggestions.map(renderSuggestion)}
      {notifications.map(renderItem)}
    </ul>
  );
}
