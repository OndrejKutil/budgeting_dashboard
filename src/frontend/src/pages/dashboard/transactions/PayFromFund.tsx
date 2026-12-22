import { AlertCircle, PiggyBank } from 'lucide-react';

import { interpolate } from '@/components/data/interpolate';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useUser } from '@/contexts/user-context';
import { fieldAria, type FormErrors } from '@/hooks/use-form-errors';
import type { Account, SavingsFund } from '@/lib/api/types';
import { formatMoneyShort } from '@/lib/currency';
import {
  currencySymbol,
  groupThousands,
  suggestedWithdrawal,
  withdrawalAmount,
  type FundPayment,
  type TransactionField,
} from './helpers';
import { OptionSwitch } from './OptionSwitch';

interface PayFromFundProps {
  payment: FundPayment;
  onChange: (payment: FundPayment) => void;
  /** Funds money can be taken from. */
  funds: SavingsFund[];
  /** The purchase as a positive amount; 0 until one is entered. */
  purchase: number;
  account: Account | undefined;
  errors: FormErrors<TransactionField>;
  clearError: (...keys: TransactionField[]) => void;
}

/** "Pay from a fund" on an expense: the purchase stays as it is, the fund pays by its own withdrawal. */
export function PayFromFund({ payment, onChange, funds, purchase, account, errors, clearError }: PayFromFundProps) {
  const { t, currency: userCurrency } = useUser();
  const currency = account?.currency ?? userCurrency;
  const fund = funds.find((f) => f.savings_funds_id_pk === payment.fundId);
  const held = fund?.current_amount ?? 0;
  const amount = fund ? withdrawalAmount(payment, purchase, held) : null;
  const suggested = suggestedWithdrawal(purchase, held);
  const value = payment.amount ?? (fund && suggested > 0 ? groupThousands(suggested) : '');
  const rest = amount !== null ? Math.round((purchase - amount) * 100) / 100 : 0;
  const roundedDown = payment.amount === null && suggested < Math.min(purchase, held);

  const amountError = fund && amount !== null && amount > held
    ? t('pages.transactions.fundHoldsLess')
    : errors.payAmount;

  return (
    <OptionSwitch
      id="pay-from-fund"
      icon={PiggyBank}
      label={t('pages.transactions.payFromFund')}
      hint={t('pages.transactions.payFromFundHint')}
      checked={payment.on}
      onCheckedChange={(on) => {
        clearError('payFund', 'payAmount');
        onChange({ on, fundId: funds.length === 1 ? funds[0].savings_funds_id_pk : payment.fundId, amount: null });
      }}
    >
      <div className="flex items-start gap-5">
        <Field htmlFor="pay-fund" label={t('pages.transactions.fund')} error={errors.payFund} className="min-w-0 flex-[1.4]">
          <Select
            value={payment.fundId}
            onValueChange={(fundId) => {
              onChange({ ...payment, fundId, amount: null });
              clearError('payFund', 'payAmount');
            }}
          >
            <SelectTrigger id="pay-fund" {...fieldAria('pay-fund', errors.payFund)}>
              <SelectValue placeholder={t('pages.transactions.selectFund')} />
            </SelectTrigger>
            <SelectContent>
              {funds.map((f) => (
                <SelectItem key={f.savings_funds_id_pk} value={f.savings_funds_id_pk}>{f.fund_name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field htmlFor="pay-amount" label={t('pages.transactions.withdraw')} className="min-w-0 flex-1">
          <div className="relative">
            <Input
              id="pay-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={(event) => {
                onChange({ ...payment, amount: event.target.value });
                clearError('payAmount');
              }}
              className="pr-8 tabular-nums"
              {...fieldAria('pay-amount', amountError)}
            />
            <span
              className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
              aria-hidden="true"
            >
              {currencySymbol(currency)}
            </span>
          </div>
        </Field>
      </div>
      <div className="mt-2 text-xs leading-normal text-muted-foreground">
        {amountError ? (
          <p id="pay-amount-error" role="alert" className="flex items-start gap-1.5 text-destructive">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{amountError}</span>
          </p>
        ) : fund && amount !== null && purchase > 0 && (
          rest < 0 ? <p>{t('pages.transactions.moreThanPurchase')}</p> : (
            <p>
              {roundedDown && `${t('pages.transactions.roundedDown')} `}
              {rest > 0 && account && t('pages.transactions.restFrom', {
                amount: formatMoneyShort(rest, currency),
                account: account.account_name,
              })}
            </p>
          )
        )}
        {fund && (
          <p>
            {interpolate(t('pages.transactions.inTheFund'), {
              amount: <SensitiveValue>{formatMoneyShort(held, userCurrency)}</SensitiveValue>,
            })}
          </p>
        )}
      </div>
    </OptionSwitch>
  );
}
