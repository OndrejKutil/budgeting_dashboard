import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FormAlert } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useUser } from '@/contexts/user-context';
import { useDebounce } from '@/hooks/use-debounce';
import { fieldAria, useFormErrors, type FormErrors } from '@/hooks/use-form-errors';
import { investmentsApi } from '@/lib/api/endpoints';
import { getErrorMessage } from '@/lib/api/client';
import type { HoldingDetail, IndexKey } from '@/lib/api/types';
import { notify } from '@/lib/notify';
import { DatePicker } from '@/components/DatePicker';
import { DeleteHolding } from './DeleteHolding';
import { INDEX_KEYS, INDEX_LABEL_KEY, splitName } from './helpers';
import { parsePositive, startForm, toRequest, worth, type HoldingForm, type PurchaseForm } from './holding-form';
import { useInvestmentFormat } from './use-investment-format';
import { useRefreshInvestments } from './use-investments';

export type HoldingDialogState = { mode: 'add' } | { mode: 'edit'; id: string };

interface HoldingDialogProps {
  /** null = closed. */
  state: HoldingDialogState | null;
  onClose: () => void;
}

export function HoldingDialog({ state, onClose }: HoldingDialogProps) {
  const { t } = useUser();
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[28.75rem]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t(state?.mode === 'edit' ? 'pages.investments.editTitle' : 'pages.investments.addAHolding')}</DialogTitle>
        </DialogHeader>
        {state?.mode === 'add' && <HoldingFields onClose={onClose} />}
        {state?.mode === 'edit' && <EditHolding id={state.id} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EditHolding({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useUser();
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['investment-holding', id],
    queryFn: async () => (await investmentsApi.getHolding(id)).data,
    // The form starts from these values once, so they are read fresh each time it opens.
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (error) {
    return (
      <QueryErrorState
        title={t('pages.investments.holdingLoadFailed')}
        error={error}
        fallback={t('common.unknownError')}
        onRetry={() => refetch()}
        retrying={isFetching}
      />
    );
  }
  if (!data) {
    return (
      <div className="space-y-5" aria-busy="true">
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} className="h-14 w-full" />
        ))}
      </div>
    );
  }
  return <HoldingFields holding={data} onClose={onClose} />;
}

function HoldingFields({ holding, onClose }: { holding?: HoldingDetail; onClose: () => void }) {
  const { t, currency: userCurrency } = useUser();
  const currency = holding?.currency ?? userCurrency;
  const format = useInvestmentFormat(currency);
  const refresh = useRefreshInvestments();
  const [form, setForm] = useState<HoldingForm>(() => startForm(holding));
  const { errors, show, clear } = useFormErrors<string>();

  const { name, ticker } = splitName(useDebounce(form.name, 400));
  const guess = useQuery({
    queryKey: ['investments', 'moves-like', name, ticker],
    queryFn: async () => (await investmentsApi.guessMovesLike(name, ticker)).data.moves_like,
    enabled: form.movesLike === null && name !== '',
  });
  const movesLike = form.movesLike ?? guess.data ?? 'all_world';

  const save = useMutation({
    mutationFn: async () => {
      const request = toRequest(form);
      if (holding) await investmentsApi.updateHolding(holding.id, request);
      else await investmentsApi.createHolding({ ...request, currency });
    },
    onSuccess: () => {
      notify.success(t(holding ? 'pages.investments.saved' : 'pages.investments.added'));
      refresh();
      onClose();
    },
  });

  const validate = () => {
    const found: FormErrors<string> = {};
    const typed = splitName(form.name).name;
    if (!typed) found.name = t('pages.investments.nameRequired');
    else if (typed.length > 120) found.name = t('pages.investments.nameTooLong');
    for (const purchase of form.purchases) {
      if (!(parsePositive(purchase.quantity) > 0)) found[`${purchase.id}-quantity`] = t('pages.investments.piecesInvalid');
      if (Number.isNaN(parsePositive(purchase.price))) found[`${purchase.id}-price`] = t('pages.investments.priceInvalid');
    }
    if (Number.isNaN(parsePositive(form.currentPrice))) found.today = t('pages.investments.priceInvalid');
    return show(found);
  };

  const setPurchase = (id: string, change: Partial<PurchaseForm>) =>
    setForm((current) => ({
      ...current,
      purchases: current.purchases.map((purchase) => (purchase.id === id ? { ...purchase, ...change } : purchase)),
    }));

  const total = worth(form);
  let worthText = '';
  if (total) {
    const { value, paid } = total;
    const key = Math.abs(value - paid) < 0.5 ? 'worthSame' : value > paid ? 'worthMore' : 'worthLess';
    worthText = t(`pages.investments.${key}`, { value: format.money(value), difference: format.money(Math.abs(value - paid)) });
  }

  const priceToday = (
    <Field htmlFor="holding-today" label={t('pages.investments.priceToday')} error={errors.today}>
      <MoneyInput
        id="holding-today"
        symbol={format.symbol}
        value={form.currentPrice}
        error={errors.today}
        onChange={(currentPrice) => {
          setForm((current) => ({ ...current, currentPrice }));
          clear('today');
        }}
      />
    </Field>
  );

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending && validate()) save.mutate();
      }}
    >
      <div className="space-y-5">
        <Field htmlFor="holding-name" label={t('pages.investments.nameOrTicker')} error={errors.name}>
          <Input
            id="holding-name"
            autoComplete="off"
            autoFocus={!holding}
            value={form.name}
            {...fieldAria('holding-name', errors.name)}
            onChange={(event) => {
              const next = event.target.value;
              setForm((current) => ({ ...current, name: next }));
              clear('name');
            }}
          />
        </Field>

        {form.purchases.map((purchase, index) => (
          <fieldset key={purchase.id} className="min-w-0">
            {index > 0 && (
              <div className="mb-3 flex items-center justify-between border-t border-border pt-4">
                <span className="text-[0.875rem] font-medium">
                  {t('pages.investments.purchaseNumber', { number: String(index + 1) })}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="-mr-2 h-8 w-8 text-muted-foreground"
                  aria-label={t('pages.investments.removePurchase', { number: String(index + 1) })}
                  onClick={() =>
                    setForm((current) => ({ ...current, purchases: current.purchases.filter(({ id }) => id !== purchase.id) }))
                  }
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            )}
            <div className="grid grid-cols-2 gap-5">
              <Field
                htmlFor={`${purchase.id}-quantity`}
                label={t('pages.investments.pieces')}
                error={errors[`${purchase.id}-quantity`]}
              >
                <Input
                  id={`${purchase.id}-quantity`}
                  inputMode="decimal"
                  autoComplete="off"
                  className="tabular-nums"
                  value={purchase.quantity}
                  {...fieldAria(`${purchase.id}-quantity`, errors[`${purchase.id}-quantity`])}
                  onChange={(event) => {
                    setPurchase(purchase.id, { quantity: event.target.value });
                    clear(`${purchase.id}-quantity`);
                  }}
                />
              </Field>
              <Field
                htmlFor={`${purchase.id}-price`}
                label={t('pages.investments.pricePaidEach')}
                error={errors[`${purchase.id}-price`]}
              >
                <MoneyInput
                  id={`${purchase.id}-price`}
                  symbol={format.symbol}
                  value={purchase.price}
                  error={errors[`${purchase.id}-price`]}
                  onChange={(price) => {
                    setPurchase(purchase.id, { price });
                    clear(`${purchase.id}-price`);
                  }}
                />
              </Field>
              <Field htmlFor={`${purchase.id}-date`} label={t('pages.investments.boughtOn')}>
                <DatePicker
                  id={`${purchase.id}-date`}
                  value={purchase.boughtOn}
                  onChange={(boughtOn) => setPurchase(purchase.id, { boughtOn })}
                />
              </Field>
              {index === 0 && priceToday}
            </div>
          </fieldset>
        ))}

        <Field htmlFor="holding-moves-like" label={t('pages.investments.movesLike')} hint={t('pages.investments.movesLikeHint')}>
          <Select value={movesLike} onValueChange={(key) => setForm((current) => ({ ...current, movesLike: key as IndexKey }))}>
            <SelectTrigger id="holding-moves-like">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INDEX_KEYS.map((key) => (
                <SelectItem key={key} value={key}>
                  {t('pages.investments.indexName', { name: t(INDEX_LABEL_KEY[key]) })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <button
            type="button"
            className="rounded-sm py-1 text-[0.875rem] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setForm((current) => ({ ...current, purchases: [...current.purchases, startForm().purchases[0]] }))}
          >
            + {t('pages.investments.addPurchase')}
          </button>
          {holding && <DeleteHolding id={holding.id} name={holding.name} onDeleted={onClose} />}
        </div>

        {save.error && <FormAlert>{getErrorMessage(save.error, t(holding ? 'pages.investments.saveFailed' : 'pages.investments.addFailed'))}</FormAlert>}
      </div>

      <DialogFooter className="mt-6 border-t border-border sm:flex-col sm:items-stretch sm:gap-3 sm:space-x-0">
        {/* Column-reversed on phones, so the text comes last here to sit above the buttons there too. */}
        <div className="order-last flex flex-col-reverse gap-2 max-sm:order-first sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" className="h-11 px-[1.125rem]" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" className="h-11 px-[1.125rem]" disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {t(holding ? 'common.save' : 'pages.investments.addHolding')}
          </Button>
        </div>
        <p className="min-h-[1.25rem] text-[0.8125rem] text-muted-foreground" aria-live="polite">
          {worthText}
        </p>
      </DialogFooter>
    </form>
  );
}

interface MoneyInputProps {
  id: string;
  symbol: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}

function MoneyInput({ id, symbol, value, error, onChange }: MoneyInputProps) {
  return (
    <div className="relative">
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        className="pr-9 tabular-nums"
        value={value}
        {...fieldAria(id, error)}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center text-[0.875rem] text-muted-foreground" aria-hidden="true">
        {symbol}
      </span>
    </div>
  );
}
