import { useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calendar as CalendarIcon, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FormAlert } from '@/components/ui/field';
import { fieldLine } from '@/components/ui/field-line';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AccountSelect } from '@/components/AccountSelect';
import { TagMultiSelect } from '@/components/TagMultiSelect';
import { useUser } from '@/contexts/user-context';
import { fieldAria, type FormErrors } from '@/hooks/use-form-errors';
import type { Account, Category, PaybackSuggestion, SavingsFund, Tag, Transaction } from '@/lib/api/types';
import { transactionsApi } from '@/lib/api/endpoints/transactions';
import { suggestFor } from '@/lib/merchant';
import { cn } from '@/lib/utils';
import { DescriptionField } from './DescriptionField';
import {
  CATEGORY_TYPE_LABEL_KEY,
  CATEGORY_TYPE_ORDER,
  DECIMAL_INPUT_PATTERN,
  DESCRIPTION_INDEX_KEY,
  currencySymbol,
  formatRate,
  isNegativeAmountInput,
  parseDecimalInput,
  toggleAmountSign,
  type TransactionField,
  type TransactionFormData,
  type TransactionMode,
} from './helpers';
import { PaybackBlock } from './PaybackBlock';
import { SaveSummary } from './SaveSummary';
import type { SharedPartDraft } from './shared-parts';
import { SharedPartsSection } from './SharedPartsSection';

interface TransactionDialogProps {
  open: boolean;
  onClose: () => void;
  /** The row being edited; null when creating or copying. */
  selectedTransaction: Transaction | null;
  isCopy: boolean;
  mode: TransactionMode;
  changeMode: (mode: TransactionMode) => void;
  formData: TransactionFormData;
  setFormData: Dispatch<SetStateAction<TransactionFormData>>;
  transferToAccountId: string;
  setTransferToAccountId: (id: string) => void;
  transferDestAmount: string;
  setTransferDestAmount: (value: string) => void;
  errors: FormErrors<TransactionField>;
  clearError: (...keys: TransactionField[]) => void;
  submitError: string | null;
  isSaving: boolean;
  onSubmit: () => void;
  categories: Category[];
  accounts: Account[];
  accountMap: Record<string, Account>;
  funds: SavingsFund[];
  tags: Tag[];
  onManageTags: () => void;
  /** Whether others can owe a part of what is being entered. */
  canShare: boolean;
  sharedParts: SharedPartDraft[] | null;
  setSharedParts: (parts: SharedPartDraft[] | null) => void;
  /** Someone this incoming amount may come from; the rest of the form waits for the answer. */
  payback: PaybackSuggestion | null;
  onLinkPayback: (payback: PaybackSuggestion) => void;
  onDismissPayback: () => void;
}

export function TransactionDialog({
  open,
  onClose,
  selectedTransaction,
  isCopy,
  mode,
  changeMode,
  formData,
  setFormData,
  transferToAccountId,
  setTransferToAccountId,
  transferDestAmount,
  setTransferDestAmount,
  errors,
  clearError,
  submitError,
  isSaving,
  onSubmit,
  categories,
  accounts,
  accountMap,
  funds,
  tags,
  onManageTags,
  canShare,
  sharedParts,
  setSharedParts,
  payback,
  onLinkPayback,
  onDismissPayback,
}: TransactionDialogProps) {
  const { t, formatDate, formatNumber, currency: userCurrency } = useUser();
  const isTransfer = mode === 'transfer';
  const isWithdrawal = mode === 'withdrawal';
  const modeRefs = useRef<Partial<Record<TransactionMode, HTMLButtonElement | null>>>({});

  // Past descriptions, fetched once and kept for the session; matching happens on the device.
  const { data: descriptionIndex = [] } = useQuery({
    queryKey: DESCRIPTION_INDEX_KEY,
    queryFn: async () => (await transactionsApi.getDescriptionIndex()).data,
    enabled: open,
    staleTime: 60 * 60 * 1000,
  });

  // What the suggestion put in each field. A field is only (re)filled while it is empty or still
  // holds the suggestion's own value -- anything you chose yourself is never overwritten.
  const [filled, setFilled] = useState<{ category?: string; account?: string; from?: string; count?: number }>({});
  useEffect(() => {
    if (open) setFilled({});
  }, [open]);

  const applyDescription = (notes: string) => {
    const prev = formData;
    const next = { ...prev, notes };
    const suggestion = isTransfer ? null : suggestFor(descriptionIndex, notes);
    const nextFilled: typeof filled = {};

    const categoryId = suggestion?.categoryId;
    const categoryOk = !!categoryId
      && mode === 'standard'
      && categories.some((c) => c.categories_id_pk.toString() === categoryId && c.is_active !== false);
    if (categoryOk && (!prev.category_id_fk || prev.category_id_fk === filled.category)) {
      next.category_id_fk = categoryId;
      nextFilled.category = categoryId;
    } else if (prev.category_id_fk && prev.category_id_fk === filled.category) {
      next.category_id_fk = '';  // the description no longer backs it: take it back out
    }

    const accountId = suggestion?.accountId;
    const accountOk = !!accountId && accounts.some((a) => a.accounts_id_pk === accountId);
    if (accountOk && (!prev.account_id_fk || prev.account_id_fk === filled.account)) {
      next.account_id_fk = accountId;
      nextFilled.account = accountId;
    } else if (prev.account_id_fk && prev.account_id_fk === filled.account) {
      next.account_id_fk = '';
    }

    if (suggestion && (nextFilled.category || nextFilled.account)) {
      nextFilled.from = suggestion.entry.text;
      nextFilled.count = suggestion.entry.count;
    }
    setFormData(next);
    setFilled(nextFilled);
    if (nextFilled.category) clearError('category');
    if (nextFilled.account) clearError('account');
  };

  const modeOptions: { value: TransactionMode; label: string; help: string | null }[] = [
    { value: 'standard', label: t('pages.transactions.modeStandard'), help: null },
    { value: 'transfer', label: t('pages.transactions.modeTransfer'), help: t('pages.transactions.transferHelp') },
    { value: 'withdrawal', label: t('pages.transactions.modeWithdrawal'), help: t('pages.transactions.withdrawalHelp') },
  ];
  const modeHelp = modeOptions.find(option => option.value === mode)?.help;
  // An existing row cannot be turned into the two rows a transfer needs.
  const isModeDisabled = (value: TransactionMode) => value === 'transfer' && !!selectedTransaction;

  // Radio-group keyboard model: the checked option is the single tab stop, arrows move the
  // selection (skipping disabled options) and wrap around.
  const handleModeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = modeOptions.filter(option => !isModeDisabled(option.value));
    const index = enabled.findIndex(option => option.value === mode);
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = (index + 1) % enabled.length;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = (index - 1 + enabled.length) % enabled.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = enabled.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = enabled[next];
    if (!target) return;
    changeMode(target.value);
    modeRefs.current[target.value]?.focus();
  };

  const isAmountNegative = isNegativeAmountInput(formData.amount);
  const amountSignActionLabel = isAmountNegative
    ? t('pages.transactions.setAmountPositive')
    : t('pages.transactions.setAmountNegative');

  const sourceCurrency = accountMap[formData.account_id_fk]?.currency;
  const destCurrency = accountMap[transferToAccountId]?.currency;
  const isCrossCurrency = isTransfer && !!transferToAccountId && !!sourceCurrency && !!destCurrency && sourceCurrency !== destCurrency;

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent
        className="sm:max-w-[28.75rem]"
        onEscapeKeyDown={event => {
          // Escape with the description list open closes the list, not the dialog.
          if (document.activeElement?.getAttribute('aria-expanded') === 'true') event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {selectedTransaction
              ? t('pages.transactions.editTitle')
              : isCopy
                ? t('pages.transactions.copyTitle')
                : t('pages.transactions.addTitle')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {selectedTransaction
              ? t('pages.transactions.editDescription')
              : isCopy
                ? t('pages.transactions.copyDescription')
                : t('pages.transactions.addDescription')}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={e => {
            e.preventDefault();
            if (!isSaving) onSubmit();
          }}
        >
          <div className="space-y-[1.125rem]">
            <FormAlert>{submitError}</FormAlert>

            {/* What kind of entry this is: underlined text tabs. One control instead of two
                checkboxes that silently cancelled each other; the help sits under it because
                a tooltip is unreachable on touch. */}
            <div className="space-y-2">
              <div
                role="radiogroup"
                aria-label={t('pages.transactions.modeLabel')}
                onKeyDown={handleModeKeyDown}
                className="flex gap-6 border-b border-border"
              >
                {modeOptions.map(({ value, label }) => {
                  const selected = mode === value;
                  return (
                    <button
                      key={value}
                      ref={el => { modeRefs.current[value] = el; }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      disabled={isModeDisabled(value)}
                      onClick={() => changeMode(value)}
                      className={cn(
                        'relative -mb-px min-h-11 whitespace-nowrap rounded-sm text-sm transition-colors sm:text-[0.90625rem]',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        'disabled:cursor-not-allowed disabled:opacity-40',
                        selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block border-b-2 py-2.5',
                          selected ? 'border-primary' : 'border-transparent',
                        )}
                      >
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
              {modeHelp && <p className="text-xs text-muted-foreground">{modeHelp}</p>}
            </div>

            {/* The amount is the headline of the form. */}
            <Field htmlFor="amount" label={t('common.amount')} error={errors.amount}>
              <div className="flex items-center gap-3">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={amountSignActionLabel}
                      aria-pressed={isAmountNegative}
                      onClick={() => setFormData(prev => ({ ...prev, amount: toggleAmountSign(prev.amount) }))}
                      className={cn(
                        'h-10 w-10 shrink-0 text-lg font-medium tabular-nums',
                        isAmountNegative && 'border-destructive/60 text-destructive hover:text-destructive',
                      )}
                    >
                      {isAmountNegative ? '−' : '+'}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>{amountSignActionLabel}</p>
                  </TooltipContent>
                </Tooltip>
                <Input
                  id="amount"
                  type="text"
                  inputMode="decimal"
                  pattern={DECIMAL_INPUT_PATTERN}
                  enterKeyHint="done"
                  autoComplete="off"
                  placeholder={formatNumber(0, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  value={formData.amount}
                  onChange={e => {
                    setFormData(prev => ({ ...prev, amount: e.target.value }));
                    clearError('amount');
                  }}
                  className={cn(
                    'h-16 min-w-0 flex-1 text-4xl font-light leading-none tracking-[-0.04em] tabular-nums sm:text-[3.5rem] md:text-[3.5rem]',
                    isAmountNegative && 'text-destructive',
                  )}
                  {...fieldAria('amount', errors.amount)}
                />
                {sourceCurrency && (
                  <span className="shrink-0 text-xl text-muted-foreground sm:text-2xl" aria-hidden="true">
                    {currencySymbol(sourceCurrency)}
                  </span>
                )}
              </div>
            </Field>

            <Field htmlFor="notes" label={t('common.notes')}>
              <DescriptionField
                id="notes"
                placeholder={t('pages.transactions.notesPlaceholder')}
                value={formData.notes}
                onChange={applyDescription}
                index={descriptionIndex}
              />
            </Field>

            <div className="grid grid-cols-1 gap-5 min-[420px]:grid-cols-2">
              <Field htmlFor="date" label={t('common.date')}>
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      id="date"
                      type="button"
                      className={cn(
                        'flex h-[2.625rem] w-full items-center justify-between gap-2 py-0 text-left text-base md:text-[0.9375rem]',
                        fieldLine,
                        !formData.date && 'text-muted-foreground dark:text-muted-foreground/80',
                      )}
                    >
                      <span className="truncate">
                        {formData.date
                          ? formatDate(formData.date, { dateStyle: 'medium' })
                          : t('pages.transactions.pickDate')}
                      </span>
                      <CalendarIcon className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={formData.date ? new Date(formData.date) : undefined}
                      onSelect={date => {
                        if (date) {
                          // Adjust for timezone offset to prevent date shifting when converting to string
                          const offsetDate = new Date(date.getTime() - (date.getTimezoneOffset() * 60000));
                          setFormData(prev => ({ ...prev, date: offsetDate.toISOString().split('T')[0] }));
                        }
                      }}
                      disabled={date => {
                        // Allow future dates (up to a year) so prepaid costs can be booked to the month they belong to
                        const maxDate = new Date();
                        maxDate.setFullYear(maxDate.getFullYear() + 1);
                        return date > maxDate || date < new Date('1900-01-01');
                      }}
                      initialFocus
                    />
                  </PopoverContent>
                </Popover>
              </Field>

              <Field
                htmlFor="account"
                label={isTransfer ? t('pages.transactions.fromAccount') : t('common.account')}
                error={errors.account}
              >
                <AccountSelect
                  id="account"
                  accounts={accounts}
                  value={formData.account_id_fk}
                  onValueChange={value => {
                    setFormData(prev => ({ ...prev, account_id_fk: value }));
                    setFilled(prev => ({ ...prev, account: undefined }));
                    clearError('account');
                  }}
                  placeholder={t('pages.transactions.selectAccount')}
                  {...fieldAria('account', errors.account)}
                />
              </Field>
            </div>

            {isTransfer && (
              <Field htmlFor="to-account" label={t('pages.transactions.toAccount')} error={errors.toAccount}>
                <AccountSelect
                  id="to-account"
                  accounts={accounts}
                  excludeIds={[formData.account_id_fk]}
                  value={transferToAccountId}
                  onValueChange={value => {
                    setTransferToAccountId(value);
                    setTransferDestAmount('');
                    clearError('toAccount', 'destAmount');
                  }}
                  placeholder={t('pages.transactions.selectDestinationAccount')}
                  {...fieldAria('to-account', errors.toAccount)}
                />
              </Field>
            )}

            {isCrossCurrency && (
              <Field
                htmlFor="dest-amount"
                label={`${t('pages.transactions.receivedAmount')} (${destCurrency})`}
                error={errors.destAmount}
                hint={t('pages.transactions.crossCurrencyNote')}
              >
                <Input
                  id="dest-amount"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={transferDestAmount}
                  onChange={e => {
                    setTransferDestAmount(e.target.value);
                    clearError('destAmount');
                  }}
                  className="tabular-nums"
                  {...fieldAria('dest-amount', errors.destAmount)}
                />
                {transferDestAmount && parseDecimalInput(formData.amount) && parseDecimalInput(transferDestAmount) && (() => {
                  // Both directions, always. Which one reads naturally depends on the pair
                  // (1 EUR = 25 CZK is obvious; 1 CZK = 0.04 EUR is not), and which side you
                  // sent from is an accident of the transfer, not of how you think about
                  // the rate — so we never make the user flip it in their head.
                  const rate = parseDecimalInput(transferDestAmount)! / Math.abs(parseDecimalInput(formData.amount)!);
                  return (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {t('pages.transactions.impliedRate')}:{' '}
                      <span className="tabular-nums">1 {sourceCurrency} = {formatRate(rate)} {destCurrency}</span>
                      {' · '}
                      <span className="tabular-nums">1 {destCurrency} = {formatRate(1 / rate)} {sourceCurrency}</span>
                    </p>
                  );
                })()}
              </Field>
            )}

            {payback && (
              <PaybackBlock
                suggestion={payback}
                isSaving={isSaving}
                onLink={() => onLinkPayback(payback)}
                onDismiss={onDismissPayback}
              />
            )}

            {mode === 'standard' && !payback && (
              <Field
                htmlFor="category"
                label={t('common.category')}
                error={errors.category}
                hint={filled.category && filled.category === formData.category_id_fk && filled.from
                  ? t('pages.transactions.suggestedFrom', { count: formatNumber(filled.count ?? 0), text: filled.from })
                  : undefined}
              >
                <Select
                  value={formData.category_id_fk}
                  onValueChange={value => {
                    setFormData(prev => ({ ...prev, category_id_fk: value }));
                    setFilled(prev => ({ ...prev, category: undefined }));
                    clearError('category');
                  }}
                >
                  <SelectTrigger id="category" {...fieldAria('category', errors.category)}>
                    <SelectValue placeholder={t('pages.transactions.selectCategory')} />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORY_TYPE_ORDER
                      .map(type => ({
                        type,
                        cats: categories
                          .filter(c => c.is_active !== false && c.type === type)
                          .sort((a, b) => a.category_name.localeCompare(b.category_name)),
                      }))
                      .filter(g => g.cats.length > 0)
                      .map((g, i) => (
                        <SelectGroup key={g.type}>
                          <SelectLabel
                            className={cn(
                              'pb-1 pl-2 pr-2 text-xs font-normal text-muted-foreground',
                              i > 0 && 'mt-1 border-t border-border pt-2',
                            )}
                          >
                            {t(CATEGORY_TYPE_LABEL_KEY[g.type])}
                          </SelectLabel>
                          {g.cats.map(cat => (
                            <SelectItem key={cat.categories_id_pk} value={cat.categories_id_pk.toString()}>
                              {cat.category_name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                  </SelectContent>
                </Select>
              </Field>
            )}

            {!isTransfer && !payback && (
              <Field
                htmlFor="fund"
                label={isWithdrawal ? t('pages.transactions.savingsFund') : t('pages.transactions.savingsFundOptional')}
                error={errors.fund}
                hint={isWithdrawal ? undefined : t('pages.transactions.fundHelp')}
              >
                <Select
                  value={formData.savings_fund_id_fk || 'none'}
                  onValueChange={value => {
                    setFormData(prev => ({ ...prev, savings_fund_id_fk: value === 'none' ? '' : value }));
                    clearError('fund');
                  }}
                >
                  <SelectTrigger id="fund" {...fieldAria('fund', errors.fund)}>
                    <SelectValue placeholder={t('pages.transactions.selectFund')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('common.none')}</SelectItem>
                    {funds
                      .filter(f => f.fund_is_active !== false)
                      .sort((a, b) => a.fund_name.localeCompare(b.fund_name))
                      .map(fund => (
                        <SelectItem key={fund.savings_funds_id_pk} value={fund.savings_funds_id_pk}>
                          {fund.fund_name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </Field>
            )}

            {canShare && (
              <SharedPartsSection
                parts={sharedParts}
                onChange={parts => {
                  setSharedParts(parts);
                  clearError('sharedParts');
                }}
                total={Math.abs(parseDecimalInput(formData.amount) ?? 0)}
                currency={sourceCurrency}
                error={errors.sharedParts}
              />
            )}

            {!isTransfer && !payback && (
              <Field
                htmlFor="tags"
                label={t('pages.transactions.tags')}
                labelAction={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                    onClick={onManageTags}
                  >
                    {t('pages.transactions.manageTags')}
                  </Button>
                }
              >
                <TagMultiSelect
                  id="tags"
                  tags={tags}
                  value={formData.tags}
                  onChange={ids => setFormData(prev => ({ ...prev, tags: ids }))}
                />
              </Field>
            )}
          </div>

          <DialogFooter className="mt-6 sm:flex-wrap sm:space-x-0 sm:gap-2">
            {(payback || (canShare && sharedParts)) && (
              <p className="order-last pb-1 text-[0.8125rem] text-muted-foreground sm:order-none sm:w-full">
                {payback || !sharedParts ? t('pages.sharedCosts.linkedNote') : (
                  <SaveSummary
                    amount={parseDecimalInput(formData.amount) ?? 0}
                    currency={sourceCurrency ?? userCurrency}
                    accountName={accountMap[formData.account_id_fk]?.account_name}
                    parts={sharedParts}
                  />
                )}
              </p>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={isSaving}>
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {selectedTransaction
                ? t('common.save')
                : isTransfer
                  ? t('pages.transactions.addTransfer')
                  : t('pages.transactions.add')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
