import { AlertCircle, CalendarIcon, Info, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Field } from '@/components/ui/field';
import { fieldLine } from '@/components/ui/field-line';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AccountSelect } from '@/components/AccountSelect';
import { TagMultiSelect } from '@/components/TagMultiSelect';
import { CategorySelectItems } from '@/components/import/CategorySelectItems';
import { FieldStatus } from '@/components/import/FieldStatus';
import { useUser } from '@/contexts/user-context';
import type { Account, Category, FieldSource, SavingsFund, Tag } from '@/lib/api/types';
import { getCurrencyFlag } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { DECIMAL_INPUT_PATTERN, isNegativeAmountInput, toggleAmountSign } from '../transactions/helpers';
import { NO_FUND, draftNeedsReview, type EditableDraft } from './draft';

function fieldRingClass(source: FieldSource | undefined): string {
  return source === 'none' ? 'border-destructive' : '';
}

interface Props {
  index: number;
  draft: EditableDraft;
  accounts: Account[];
  categories: Category[];
  funds: SavingsFund[];
  tags: Tag[];
  onChange: (patch: Partial<EditableDraft>) => void;
  onRemove: () => void;
}

/** One transaction read off the screenshot, with every field open for fixing before the import. */
export function DraftRow({ index: i, draft, accounts, categories, funds, tags, onChange, onRemove }: Props) {
  const { t, formatDate } = useUser();
  const needsInput = (source: FieldSource | undefined) => (source === 'none' ? t('pages.screenshotImport.needsInput') : undefined);
  const flagged = draftNeedsReview(draft);
  const draftCurrency = accounts.find((a) => a.accounts_id_pk === draft.account_id_fk)?.currency ?? null;
  const currencyMismatch =
    draft.screenshot_currency !== null &&
    draftCurrency !== null &&
    draft.screenshot_currency !== draftCurrency;

  return (
    <li
      className={cn(
        'border-b border-border py-6 pl-4',
        // The side line marks a draft that still needs input; the heading says so in words too.
        flagged ? 'border-l-[3px] border-l-destructive' : 'border-l-[3px] border-l-transparent',
      )}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <h3 className="text-[0.9375rem]">{t('pages.screenshotImport.draftNumber', { n: i + 1 })}</h3>
          {flagged && (
            <span className="inline-flex items-center gap-1 text-[0.8125rem] text-destructive">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {t('pages.screenshotImport.needsInput')}
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
          aria-label={t('pages.screenshotImport.removeDraft')}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      {draft.warnings.length > 0 && (
        <div className="mb-5 text-[0.8125rem] text-warning">
          <p className="flex items-center gap-1.5">
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
            {t('pages.screenshotImport.warningsTitle')}
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {draft.warnings.map((warning, wi) => (
              <li key={wi}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-3">
        <Field
          htmlFor={`merchant-${i}`}
          label={t('pages.transactions.merchant')}
          error={needsInput(draft.field_sources.merchant)}
          labelAction={<FieldStatus source={draft.field_sources.merchant} defaultedLabel={t('pages.screenshotImport.defaulted')} />}
        >
          <Input
            id={`merchant-${i}`}
            value={draft.merchant}
            onChange={(e) => onChange({ merchant: e.target.value })}
            placeholder={t('pages.transactions.notesPlaceholder')}
            maxLength={200}
            className={cn(fieldRingClass(draft.field_sources.merchant))}
          />
        </Field>

        {draft.notes !== null && (
          <Field htmlFor={`notes-${i}`} label={t('common.notes')}>
            <Input
              id={`notes-${i}`}
              value={draft.notes}
              onChange={(e) => onChange({ notes: e.target.value })}
            />
          </Field>
        )}

        <Field
          htmlFor={`amount-${i}`}
          label={t('common.amount')}
          error={needsInput(draft.field_sources.amount)}
          hint={
            currencyMismatch
              ? t('pages.screenshotImport.currencyMismatch', {
                  screenshot: draft.screenshot_currency ?? '',
                  account: draftCurrency ?? '',
                })
              : undefined
          }
          labelAction={<FieldStatus source={draft.field_sources.amount} defaultedLabel={t('pages.screenshotImport.defaulted')} />}
        >
          <div className="flex items-end gap-3">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={
                    isNegativeAmountInput(draft.amount)
                      ? t('pages.transactions.setAmountPositive')
                      : t('pages.transactions.setAmountNegative')
                  }
                  onClick={() => onChange({ amount: toggleAmountSign(draft.amount) })}
                  className={cn(
                    'flex h-[42px] w-8 shrink-0 items-center justify-center text-lg tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    fieldLine,
                    isNegativeAmountInput(draft.amount) ? 'text-destructive' : 'text-success',
                  )}
                >
                  {isNegativeAmountInput(draft.amount) ? '−' : '+'}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                <p>
                  {isNegativeAmountInput(draft.amount)
                    ? t('pages.transactions.setAmountPositive')
                    : t('pages.transactions.setAmountNegative')}
                </p>
              </TooltipContent>
            </Tooltip>
            <Input
              id={`amount-${i}`}
              type="text"
              inputMode="decimal"
              pattern={DECIMAL_INPUT_PATTERN}
              value={draft.amount}
              onChange={(e) => onChange({ amount: e.target.value })}
              className={cn('min-w-0 flex-1 tabular-nums', fieldRingClass(draft.field_sources.amount))}
            />
            {/* Always the account's currency -- that's what the transaction is saved in. */}
            <span
              className={cn(
                'flex h-[42px] shrink-0 items-center text-[0.9375rem] tabular-nums',
                fieldLine,
                currencyMismatch ? 'text-warning' : 'text-muted-foreground',
              )}
              aria-label={t('common.currency')}
            >
              {draftCurrency ? `${getCurrencyFlag(draftCurrency)} ${draftCurrency}` : '—'}
            </span>
          </div>
        </Field>

        <Field
          htmlFor={`date-${i}`}
          label={t('common.date')}
          error={needsInput(draft.field_sources.date)}
          labelAction={<FieldStatus source={draft.field_sources.date} defaultedLabel={t('pages.screenshotImport.defaulted')} />}
        >
          <Popover>
            <PopoverTrigger asChild>
              <button
                id={`date-${i}`}
                type="button"
                className={cn(
                  'flex h-[42px] w-full items-center justify-between gap-2 py-0 text-left text-base md:text-[15px]',
                  fieldLine,
                  !draft.date && 'text-muted-foreground',
                  fieldRingClass(draft.field_sources.date),
                )}
              >
                <span className="truncate">
                  {draft.date ? formatDate(draft.date, { dateStyle: 'long' }) : t('pages.transactions.pickDate')}
                </span>
                <CalendarIcon className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                selected={draft.date ? new Date(draft.date) : undefined}
                onSelect={(date) => {
                  if (date) {
                    // Adjust for timezone offset to prevent date shifting when converting to string
                    const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
                    onChange({ date: offsetDate.toISOString().split('T')[0] });
                  }
                }}
                disabled={(date) => date > new Date() || date < new Date('1900-01-01')}
                initialFocus
              />
            </PopoverContent>
          </Popover>
        </Field>

        <Field
          htmlFor={`account-${i}`}
          label={t('common.account')}
          error={needsInput(draft.field_sources.account_id_fk)}
          labelAction={
            <FieldStatus
              source={draft.field_sources.account_id_fk}
              defaultedLabel={t('pages.screenshotImport.defaulted')}
              fromHistoryLabel={t('pages.screenshotImport.fromHistory')}
              fromHistoryHint={t('pages.screenshotImport.fromHistoryHint')}
            />
          }
        >
          <AccountSelect
            id={`account-${i}`}
            accounts={accounts}
            value={draft.account_id_fk}
            onValueChange={(value) => onChange({ account_id_fk: value })}
            placeholder={t('pages.transactions.selectAccount')}
            className={cn(fieldRingClass(draft.field_sources.account_id_fk))}
          />
        </Field>

        <Field
          htmlFor={`category-${i}`}
          label={t('common.category')}
          error={needsInput(draft.field_sources.category_id_fk)}
          labelAction={
            <FieldStatus
              source={draft.field_sources.category_id_fk}
              defaultedLabel={t('pages.screenshotImport.defaulted')}
              fromHistoryLabel={t('pages.screenshotImport.fromHistory')}
              fromHistoryHint={t('pages.screenshotImport.fromHistoryHint')}
            />
          }
        >
          <Select value={draft.category_id_fk} onValueChange={(value) => onChange({ category_id_fk: value })}>
            <SelectTrigger id={`category-${i}`} className={cn(fieldRingClass(draft.field_sources.category_id_fk))}>
              <SelectValue placeholder={t('pages.transactions.selectCategory')} />
            </SelectTrigger>
            <SelectContent>
              <CategorySelectItems categories={categories} t={t} />
            </SelectContent>
          </Select>
        </Field>

        <Field htmlFor={`fund-${i}`} label={t('pages.transactions.savingsFundOptional')}>
          <Select
            value={draft.savings_fund_id_fk || NO_FUND}
            onValueChange={(value) => onChange({ savings_fund_id_fk: value === NO_FUND ? '' : value })}
          >
            <SelectTrigger id={`fund-${i}`}>
              <SelectValue placeholder={t('pages.transactions.selectFund')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_FUND}>{t('common.none')}</SelectItem>
              {funds.map((fund) => (
                <SelectItem key={fund.savings_funds_id_pk} value={fund.savings_funds_id_pk}>
                  {fund.fund_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field htmlFor={`tags-${i}`} label={t('pages.transactions.tags')}>
          <TagMultiSelect
            id={`tags-${i}`}
            tags={tags}
            value={draft.tags}
            onChange={(ids) => onChange({ tags: ids })}
            pendingNames={draft.new_tag_names}
            onPendingNamesChange={(names) => onChange({ new_tag_names: names })}
            pendingLabel={t('pages.screenshotImport.newTag')}
          />
        </Field>
      </div>
    </li>
  );
}
