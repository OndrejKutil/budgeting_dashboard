import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FormAlert } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useUser } from '@/contexts/user-context';
import { fieldAria, useFormErrors } from '@/hooks/use-form-errors';
import { getErrorMessage } from '@/lib/api/client';
import { sharedCostsApi } from '@/lib/api/endpoints';
import type { SharedPerson } from '@/lib/api/types';
import { SUPPORTED_CURRENCIES } from '@/lib/currency';
import { toLocalDateString } from '@/lib/dates';
import { notify } from '@/lib/notify';
import { parseDecimalInput } from '../transactions/helpers';
import { DatePicker } from '@/components/DatePicker';
import { matchingPeople, sameName } from './helpers';
import { PersonChips } from './PersonChips';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  people: SharedPerson[];
}

/** "Add what I owe": something another person paid for the user. */
export function AddOwedDialog({ open, onOpenChange, people }: Props) {
  const { t, currency: userCurrency } = useUser();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(userCurrency);
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(() => toLocalDateString(new Date()));
  const { errors, show, clear, reset } = useFormErrors<'person' | 'amount'>();

  const save = useMutation({
    mutationFn: sharedCostsApi.addOwed,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shared-costs'] });
      onOpenChange(false);
      notify.success(t('pages.sharedCosts.owedSaved'));
    },
  });

  const { reset: resetSave } = save;
  useEffect(() => {
    if (!open) return;
    setName('');
    setAmount('');
    setCurrency(userCurrency);
    setDescription('');
    setDate(toLocalDateString(new Date()));
    reset();
    resetSave();
  }, [open, userCurrency, reset, resetSave]);

  const submit = () => {
    const value = parseDecimalInput(amount);
    const rounded = value === null ? 0 : Math.round(value * 100) / 100;
    if (!show({
      ...(name.trim() ? {} : { person: t('pages.sharedCosts.personRequired') }),
      ...(rounded > 0 ? {} : { amount: t('pages.sharedCosts.amountRequired') }),
    })) return;
    save.mutate({ person_name: name, amount: rounded, currency, cost_date: date, description: description.trim() || null });
  };

  const picked = people.some((person) => sameName(person.person_name, name));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[28.75rem]">
        <DialogHeader>
          <DialogTitle>{t('pages.sharedCosts.addOwed')}</DialogTitle>
          <DialogDescription>{t('pages.sharedCosts.owedNote')}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(event) => { event.preventDefault(); if (!save.isPending) submit(); }}>
          <div className="space-y-[1.125rem]">
            <FormAlert>{save.error ? getErrorMessage(save.error, t('pages.sharedCosts.saveFailed')) : null}</FormAlert>
            <Field htmlFor="owed-person" label={t('pages.sharedCosts.person')} error={errors.person}>
              <Input
                id="owed-person"
                autoComplete="off"
                maxLength={80}
                placeholder={t('pages.sharedCosts.personPlaceholder')}
                value={name}
                onChange={(event) => { setName(event.target.value); clear('person'); }}
                {...fieldAria('owed-person', errors.person)}
              />
              {!picked && (
                <PersonChips
                  people={matchingPeople(people, name)}
                  onPick={(person) => { setName(person.person_name); clear('person'); }}
                />
              )}
            </Field>
            <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-5">
              <Field htmlFor="owed-amount" label={t('common.amount')} error={errors.amount} hint={t('pages.sharedCosts.owedAmountHint')}>
                <Input
                  id="owed-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  className="tabular-nums"
                  value={amount}
                  onChange={(event) => { setAmount(event.target.value); clear('amount'); }}
                  {...fieldAria('owed-amount', errors.amount)}
                />
              </Field>
              <Field htmlFor="owed-currency" label={t('common.currency')}>
                <Select value={currency} onValueChange={setCurrency}>
                  <SelectTrigger id="owed-currency"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SUPPORTED_CURRENCIES.map((code) => <SelectItem key={code} value={code}>{code}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field htmlFor="owed-what" label={t('pages.sharedCosts.whatFor')}>
              <Input
                id="owed-what"
                autoComplete="off"
                maxLength={200}
                placeholder={t('pages.sharedCosts.whatForPlaceholder')}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>
            <Field htmlFor="owed-date" label={t('common.date')}>
              <DatePicker id="owed-date" value={date} onChange={setDate} />
            </Field>
          </div>
          <DialogFooter className="mt-6 sm:gap-2 sm:space-x-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
