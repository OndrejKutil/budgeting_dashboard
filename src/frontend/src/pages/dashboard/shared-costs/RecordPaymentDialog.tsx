import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { AccountSelect } from '@/components/AccountSelect';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FormAlert } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useUser } from '@/contexts/user-context';
import { useDebounce } from '@/hooks/use-debounce';
import { fieldAria, useFormErrors } from '@/hooks/use-form-errors';
import { getErrorMessage } from '@/lib/api/client';
import { accountsApi, categoriesApi, sharedCostsApi, transactionsApi } from '@/lib/api/endpoints';
import type { SharedBalance } from '@/lib/api/types';
import { toLocalDateString } from '@/lib/dates';
import { notify } from '@/lib/notify';
import { invalidateTransactionData } from '@/lib/query-invalidation';
import { currencySymbol, parseDecimalInput } from '../transactions/helpers';
import { DatePicker } from '@/components/DatePicker';
import { debtText, plainDate, shortDateOptions } from './helpers';

const NO_TRANSACTION = '';

interface Props {
  /** The debt being paid; null while the dialog is closed. */
  balance: SharedBalance | null;
  onClose: () => void;
}

export function RecordPaymentDialog({ balance, onClose }: Props) {
  return (
    <Dialog open={balance !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[28.75rem]">
        {balance && <PaymentForm key={`${balance.person_id}:${balance.direction}:${balance.currency}`} balance={balance} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Mark as paid" for money owed to the user, where an incoming transaction of the same amount can
 * be linked, and "Record payment" for money the user owes, which becomes an expense by default.
 */
function PaymentForm({ balance, onClose }: { balance: SharedBalance; onClose: () => void }) {
  const { t, formatDate } = useUser();
  const queryClient = useQueryClient();
  const { person_id, person_name: name, currency, open_amount: openAmount } = balance;
  const owedToMe = balance.direction === 'owed_to_me';

  const [amount, setAmount] = useState(() => String(openAmount));
  const [date, setDate] = useState(() => toLocalDateString(new Date()));
  const [transactionId, setTransactionId] = useState(NO_TRANSACTION);
  const [asExpense, setAsExpense] = useState(!owedToMe);
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const { errors, show, clear } = useFormErrors<'amount' | 'account' | 'category'>();

  const accounts = useQuery({ queryKey: ['accounts'], queryFn: async () => (await accountsApi.getAll()).data || [] });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await categoriesApi.getAll()).data || [],
    enabled: !owedToMe,
  });
  const usableAccounts = (accounts.data ?? []).filter((a) => a.currency === currency && a.account_is_active !== false);
  const onlyAccount = usableAccounts.length === 1 ? usableAccounts[0].accounts_id_pk : '';
  useEffect(() => {
    if (onlyAccount) setAccountId(onlyAccount);
  }, [onlyAccount]);
  const canAddExpense = !accounts.data || usableAccounts.length > 0;

  const parsed = parseDecimalInput(amount);
  const value = parsed === null ? 0 : Math.round(parsed * 100) / 100;

  // Money that came in with exactly this amount and isn't linked to anyone yet.
  const searched = useDebounce(value, 400);
  const { data: incoming = [] } = useQuery({
    queryKey: ['transactions', 'payback-candidates', searched, balance.oldest_date],
    queryFn: async () =>
      (await transactionsApi.getAll({ min_amount: searched, max_amount: searched, start_date: balance.oldest_date, limit: 50 })).data ?? [],
    enabled: owedToMe && searched > 0,
  });
  const candidates = searched === value
    ? incoming
        .filter((tx) => tx.counted_amount === tx.amount && usableAccounts.some((a) => a.accounts_id_pk === tx.account_id_fk))
        .slice(0, 4)
    : [];
  const linked = candidates.find((tx) => tx.id_pk === transactionId);

  const save = useMutation({
    mutationFn: sharedCostsApi.recordPayback,
    onSuccess: () => {
      invalidateTransactionData(queryClient);
      onClose();
      notify.success(t('pages.sharedCosts.paymentRecorded'));
    },
  });

  const submit = () => {
    const withExpense = asExpense && canAddExpense;
    if (!show({
      ...(value <= 0
        ? { amount: t('pages.sharedCosts.amountRequired') }
        : value > openAmount
          ? { amount: t('pages.sharedCosts.amountTooHigh', { amount: debtText(openAmount, currency) }) }
          : {}),
      ...(withExpense && !accountId ? { account: t('pages.transactions.accountRequired') } : {}),
      ...(withExpense && !categoryId ? { category: t('pages.transactions.categoryRequired') } : {}),
    })) return;
    save.mutate({
      person_id,
      direction: owedToMe ? 'received' : 'paid',
      currency,
      amount: value,
      ...(linked ? { transaction_id: linked.id_pk } : { paid_on: date }),
      ...(withExpense
        ? {
            expense: {
              account_id_fk: accountId,
              category_id_fk: Number(categoryId),
              notes: balance.label || t('pages.sharedCosts.expenseNote', { name }),
            },
          }
        : {}),
    });
  };

  const choices = [
    { id: NO_TRANSACTION, title: t('pages.sharedCosts.notInApp'), detail: null as string | null },
    ...candidates.map((tx) => ({
      id: tx.id_pk,
      title: tx.merchant || tx.notes || t('pages.transactions.noDescription'),
      detail: [
        formatDate(plainDate(tx.date), shortDateOptions(tx.date)),
        usableAccounts.find((a) => a.accounts_id_pk === tx.account_id_fk)?.account_name,
      ].filter(Boolean).join(' · '),
    })),
  ];
  const title = owedToMe ? t('pages.sharedCosts.markAsPaid') : t('pages.sharedCosts.recordPayment');

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          <SensitiveValue>
            {t(owedToMe ? 'pages.sharedCosts.markDescription' : 'pages.sharedCosts.recordDescription', {
              name, amount: debtText(openAmount, currency),
            })}
          </SensitiveValue>
        </DialogDescription>
      </DialogHeader>
      <form noValidate onSubmit={(event) => { event.preventDefault(); if (!save.isPending) submit(); }}>
        <div className="space-y-[1.125rem]">
          <FormAlert>{save.error ? getErrorMessage(save.error, t('pages.sharedCosts.paymentFailed')) : null}</FormAlert>
          <div className="grid grid-cols-1 gap-5 min-[420px]:grid-cols-2">
            <Field htmlFor="payment-amount" label={t('common.amount')} error={errors.amount}>
              <div className="relative">
                <Input
                  id="payment-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  className="pr-10 tabular-nums"
                  value={amount}
                  onChange={(event) => { setAmount(event.target.value); setTransactionId(NO_TRANSACTION); clear('amount'); }}
                  {...fieldAria('payment-amount', errors.amount)}
                />
                <span className="absolute right-0 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">
                  {currencySymbol(currency)}
                </span>
              </div>
            </Field>
            {/* A linked transaction has its own date. */}
            {!linked && (
              <Field htmlFor="payment-date" label={t('common.date')}>
                <DatePicker id="payment-date" value={date} onChange={setDate} />
              </Field>
            )}
          </div>

          {owedToMe && candidates.length > 0 && (
            <fieldset>
              <legend className="pb-1.5 text-[0.8125rem] text-muted-foreground">{t('pages.sharedCosts.whichPayment')}</legend>
              {choices.map((choice) => (
                <label
                  key={choice.id}
                  className="flex min-h-12 cursor-pointer items-center gap-3 border-t border-border py-2 text-[0.9375rem]"
                >
                  <input
                    type="radio"
                    name="payment-transaction"
                    value={choice.id}
                    checked={transactionId === choice.id}
                    onChange={() => setTransactionId(choice.id)}
                    className="h-4 w-4 shrink-0 accent-primary"
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{choice.title}</span>
                    {choice.detail && <span className="block truncate text-[0.8125rem] text-muted-foreground">{choice.detail}</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {!owedToMe && !canAddExpense && (
            <p className="text-[0.8125rem] text-muted-foreground">{t('pages.sharedCosts.noAccountInCurrency', { currency })}</p>
          )}
          {!owedToMe && canAddExpense && (
            <div className="border-t border-border pt-3">
              <div className="flex items-center justify-between gap-4">
                <label htmlFor="payment-as-expense" className="min-w-0 cursor-pointer">
                  <span className="block text-[0.9375rem]">{t('pages.sharedCosts.addExpense')}</span>
                  <span className="block text-[0.8125rem] text-muted-foreground">{t('pages.sharedCosts.addExpenseHint')}</span>
                </label>
                <Switch id="payment-as-expense" checked={asExpense} onCheckedChange={setAsExpense} />
              </div>
              {asExpense && (
                <div className="mt-4 grid grid-cols-1 gap-5 min-[420px]:grid-cols-2">
                  <Field htmlFor="payment-account" label={t('common.account')} error={errors.account}>
                    <AccountSelect
                      id="payment-account"
                      accounts={usableAccounts}
                      value={accountId}
                      onValueChange={(id) => { setAccountId(id); clear('account'); }}
                      placeholder={t('pages.transactions.selectAccount')}
                      {...fieldAria('payment-account', errors.account)}
                    />
                  </Field>
                  <Field htmlFor="payment-category" label={t('common.category')} error={errors.category}>
                    <Select value={categoryId} onValueChange={(id) => { setCategoryId(id); clear('category'); }}>
                      <SelectTrigger id="payment-category" {...fieldAria('payment-category', errors.category)}>
                        <SelectValue placeholder={t('pages.transactions.selectCategory')} />
                      </SelectTrigger>
                      <SelectContent>
                        {categories
                          .filter((c) => c.type === 'expense' && c.is_active !== false)
                          .sort((a, b) => a.category_name.localeCompare(b.category_name))
                          .map((c) => (
                            <SelectItem key={c.categories_id_pk} value={String(c.categories_id_pk)}>{c.category_name}</SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              )}
            </div>
          )}

          {(owedToMe || !asExpense || !canAddExpense) && (
            <p className="text-[0.8125rem] text-muted-foreground">
              {linked ? t('pages.sharedCosts.linkedNote') : t('pages.sharedCosts.paidNote')}
            </p>
          )}
        </div>
        <DialogFooter className="mt-6 sm:gap-2 sm:space-x-0">
          <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {title}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
