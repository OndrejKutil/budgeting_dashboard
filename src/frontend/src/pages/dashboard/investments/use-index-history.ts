import { useQuery } from '@tanstack/react-query';
import { investmentScenariosApi } from '@/lib/api/endpoints';

/** Past index prices and crashes. They change once a day, so one load lasts for the whole visit. */
export function useIndexHistory(currency: string) {
  return useQuery({
    queryKey: ['investment-index-history', currency],
    queryFn: () => investmentScenariosApi.getIndexHistory(currency),
    staleTime: Infinity,
    gcTime: Infinity,
  });
}
