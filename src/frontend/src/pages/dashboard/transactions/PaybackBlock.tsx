import { Check, Link2, Loader2 } from 'lucide-react';
import { SensitiveValue } from '@/components/privacy/SensitiveValue';
import { Button } from '@/components/ui/button';
import { useUser } from '@/contexts/user-context';
import type { PaybackSuggestion } from '@/lib/api/types';
import { debtText, plainDate, shortDateOptions } from '../shared-costs/helpers';
import { PersonAvatar } from '../shared-costs/PersonAvatar';

interface Props {
  suggestion: PaybackSuggestion;
  isSaving: boolean;
  onLink: () => void;
  onDismiss: () => void;
}

/** Asks whether the incoming money is somebody paying the user back. */
export function PaybackBlock({ suggestion, isSaving, onLink, onDismiss }: Props) {
  const { t, formatDate } = useUser();
  const { person_name: name, currency, costs } = suggestion;
  return (
    <div className="rounded-2xl border border-foreground/25 p-[1.125rem]">
      <div className="flex items-center gap-3 pb-3.5" role="status">
        <PersonAvatar name={name} className="h-9 w-9 text-xs" />
        <div className="min-w-0">
          <p className="text-[0.9375rem] font-medium">
            <SensitiveValue>{t('pages.sharedCosts.owesYouAmount', { name, amount: debtText(suggestion.amount, currency) })}</SensitiveValue>
          </p>
          <p className="text-[0.8125rem] text-muted-foreground">{t('pages.sharedCosts.isPayback')}</p>
        </div>
      </div>
      <ul>
        {costs.map((cost) => (
          <li key={cost.shared_cost_id} className="flex items-center gap-2.5 border-t border-foreground/[0.12] py-2.5 text-sm">
            <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {cost.label}, {formatDate(plainDate(cost.cost_date), shortDateOptions(cost.cost_date))}
            </span>
            <span className="whitespace-nowrap tabular-nums"><SensitiveValue>{debtText(cost.open_amount, currency)}</SensitiveValue></span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 pt-2.5">
        <Button type="button" className="h-11 px-[1.125rem]" disabled={isSaving} onClick={onLink}>
          {isSaving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Link2 aria-hidden="true" />}
          {t('pages.sharedCosts.linkIt')}
        </Button>
        <Button type="button" variant="outline" className="h-11 px-[1.125rem]" disabled={isSaving} onClick={onDismiss}>
          {t('pages.sharedCosts.isIncome')}
        </Button>
      </div>
    </div>
  );
}
