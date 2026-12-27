import { createLucideIcon } from 'lucide-react';

import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Checkbox } from '@/components/ui/checkbox';
import { useUser } from '@/contexts/user-context';
import { formatMoneyShort } from '@/lib/currency';
import { pluralKey } from '@/lib/i18n/plural';
import { OptionSwitch } from './OptionSwitch';
import type { OneOffMarking } from './use-one-off';

const CircleOne = createLucideIcon('CircleOne', [
  ['circle', { cx: '12', cy: '12', r: '9', key: 'circle' }],
  ['path', { d: 'M10 9.5 12.5 8v8', key: 'one' }],
]);

const GROUP_LABEL = {
  saving: 'pages.transactions.oneOffSaving',
  investment: 'pages.transactions.oneOffInvestment',
  withdrawal: 'pages.transactions.oneOffWithdrawal',
} as const;

interface OneOffSectionProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  marking: OneOffMarking;
}

/** "One-off" on a transaction, with the transactions of the same day that belong to it. */
export function OneOffSection({ checked, onCheckedChange, marking }: OneOffSectionProps) {
  const { t, locale } = useUser();
  const { choices } = marking;
  const heading = !checked
    ? t('pages.transactions.oneOffAlsoUndo')
    : choices[0]?.key === 'withdrawal'
      ? t('pages.transactions.oneOffAlsoWithdrawals')
      : t('pages.transactions.oneOffAlso');
  return (
    <OptionSwitch
      id="one-off"
      icon={CircleOne}
      label={t('pages.transactions.oneOff')}
      hint={t('pages.transactions.oneOffHint')}
      checked={checked}
      onCheckedChange={onCheckedChange}
      open={choices.length > 0}
    >
      <fieldset>
        <legend className="pb-1 text-xs text-muted-foreground">{heading}</legend>
        {choices.map((choice) => (
          <label
            key={choice.key}
            className="flex min-h-12 cursor-pointer items-center gap-3 border-t border-border text-[0.9375rem]"
          >
            <Checkbox checked={choice.checked} onCheckedChange={() => marking.toggle(choice.key)} className="h-5 w-5" />
            <span className="min-w-0 flex-1">
              {t(GROUP_LABEL[choice.key])}{' '}
              <span className="text-[0.8125rem] text-muted-foreground">
                {t(pluralKey(locale, choice.count, 'pages.transactions.count'), { count: choice.count })}
              </span>
            </span>
            {choice.total !== null && (
              <span className="whitespace-nowrap tabular-nums">
                <SensitiveValue>
                  {choice.total < 0 ? '−' : '+'}{formatMoneyShort(Math.abs(choice.total), choice.currency)}
                </SensitiveValue>
              </span>
            )}
          </label>
        ))}
      </fieldset>
    </OptionSwitch>
  );
}
