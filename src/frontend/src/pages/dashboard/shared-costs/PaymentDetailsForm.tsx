import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FormAlert } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useUser } from '@/contexts/user-context';
import { fieldAria } from '@/hooks/use-form-errors';
import { ApiError, getErrorMessage } from '@/lib/api/client';
import { sharedCostsApi } from '@/lib/api/endpoints';
import type { PaymentDetails } from '@/lib/api/types';
import { formatIban } from './helpers';

interface Props {
  /** What is saved now; null the first time. */
  details: PaymentDetails | null;
  submitLabel: string;
  onCancel: () => void;
  onSaved: () => void;
}

/** Contents of a dialog that asks for the account people should pay the user back to. */
export function PaymentDetailsForm({ details, submitLabel, onCancel, onSaved }: Props) {
  const { t, profile } = useUser();
  const queryClient = useQueryClient();
  const [account, setAccount] = useState(details ? formatIban(details.iban) : '');
  const [payeeName, setPayeeName] = useState(
    details ? details.payee_name ?? '' : (profile?.user_metadata?.full_name ?? '').slice(0, 35),
  );
  const [missing, setMissing] = useState(false);

  const save = useMutation({
    mutationFn: sharedCostsApi.savePaymentDetails,
    onSuccess: async () => {
      // Awaited: the payment request behind this form needs the account before it is shown.
      await queryClient.invalidateQueries({ queryKey: ['shared-costs'] });
      onSaved();
    },
  });

  const rejected = save.error instanceof ApiError && [400, 422].includes(save.error.status);
  const accountError = missing || rejected ? t('pages.sharedCosts.accountInvalid') : undefined;

  return (
    <>
      <DialogHeader className="space-y-4 pr-6">
        <DialogTitle>{t('pages.sharedCosts.firstTitle')}</DialogTitle>
        <DialogDescription className="text-[0.9375rem] leading-relaxed">{t('pages.sharedCosts.firstDescription')}</DialogDescription>
      </DialogHeader>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (save.isPending) return;
          setMissing(!account.trim());
          if (account.trim()) save.mutate({ account, payee_name: payeeName.trim() || null });
        }}
      >
        <div className="space-y-[1.125rem]">
          <FormAlert>{save.error && !rejected ? getErrorMessage(save.error, t('pages.sharedCosts.saveFailed')) : null}</FormAlert>
          <Field htmlFor="payment-iban" label={t('pages.sharedCosts.account')} error={accountError}>
            <Input
              id="payment-iban"
              autoFocus
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={60}
              className="tabular-nums"
              value={account}
              onChange={(event) => { setAccount(event.target.value); setMissing(false); save.reset(); }}
              {...fieldAria('payment-iban', accountError)}
            />
          </Field>
          <Field htmlFor="payment-payee" label={t('pages.sharedCosts.payeeName')}>
            <Input
              id="payment-payee"
              autoComplete="name"
              maxLength={35}
              value={payeeName}
              onChange={(event) => setPayeeName(event.target.value)}
            />
          </Field>
        </div>
        <DialogFooter className="mt-6 sm:gap-2 sm:space-x-0">
          <Button type="button" variant="outline" className="h-11" onClick={onCancel}>{t('common.cancel')}</Button>
          <Button type="submit" className="h-11" disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {submitLabel}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
