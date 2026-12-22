import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { useUser } from '@/contexts/user-context';
import { debtText } from '../shared-costs/helpers';
import { partAmount, type SharedPartDraft } from './shared-parts';

/** " Tomáš owes you 450 Kč.", after the sentence that says what saving will do. */
export function OwedSentence({ parts, currency }: { parts: SharedPartDraft[]; currency: string }) {
  const { t } = useUser();
  return (
    <SensitiveValue>
      {parts
        .filter((part) => part.name.trim() && partAmount(part) > 0)
        .map((part) => ` ${t('pages.sharedCosts.personOwes', { name: part.name.trim(), amount: debtText(partAmount(part), currency) })}`)
        .join('')}
    </SensitiveValue>
  );
}
