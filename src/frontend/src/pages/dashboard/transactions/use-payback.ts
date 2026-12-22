import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDebounce } from '@/hooks/use-debounce';
import { sharedCostsApi } from '@/lib/api/endpoints';
import type { PaybackSuggestion } from '@/lib/api/types';
import { parseDecimalInput, type TransactionFormData } from './helpers';

/**
 * Someone whose open debt matches the incoming amount being typed. `dismiss` is the answer
 * "it's income", and holds until the form closes.
 */
export function usePayback(active: boolean, formData: TransactionFormData, currency: string | undefined) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!active) setDismissed(false);
  }, [active]);

  const amount = parseDecimalInput(formData.amount) ?? 0;
  const settledAmount = useDebounce(amount, 400);
  const { date } = formData;
  const enabled = active && !dismissed && amount > 0 && amount === settledAmount && !!currency && !!date;
  const { data = [] } = useQuery({
    queryKey: ['shared-costs', 'payback-suggestions', amount, currency, date],
    queryFn: () => sharedCostsApi.getPaybackSuggestions({ amount, currency: currency!, date }),
    enabled,
  });

  const written = `${formData.merchant} ${formData.notes}`.toLocaleLowerCase();
  const suggestion: PaybackSuggestion | null = enabled
    ? data.find((entry) => written.includes(entry.person_name.toLocaleLowerCase())) ?? data[0] ?? null
    : null;
  return { suggestion, dismiss: () => setDismissed(true) };
}
