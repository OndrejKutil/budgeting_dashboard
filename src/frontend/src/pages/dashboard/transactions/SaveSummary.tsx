import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';
import { debtText } from '../shared-costs/helpers';
import { partAmount, type SharedPartDraft } from './shared-parts';

interface Props {
  /** Signed, as it will be saved. */
  amount: number;
  currency: string;
  accountName: string | undefined;
  parts: SharedPartDraft[];
}

/** What saving will do, in one line above the buttons. */
export function SaveSummary({ amount, currency, accountName, parts }: Props) {
  const { t } = useUser();
  const saved = `${amount < 0 ? '−' : ''}${debtText(Math.abs(amount), currency)}`;
  return (
    <SensitiveValue>
      {[
        accountName
          ? t('pages.sharedCosts.saves', { amount: saved, account: accountName })
          : t('pages.sharedCosts.savesNoAccount', { amount: saved }),
        ...parts
          .filter((part) => part.name.trim() && partAmount(part) > 0)
          .map((part) => t('pages.sharedCosts.personOwes', { name: part.name.trim(), amount: debtText(partAmount(part), currency) })),
      ].join(' ')}
    </SensitiveValue>
  );
}
