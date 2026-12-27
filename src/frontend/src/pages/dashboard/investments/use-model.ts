import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { investmentScenariosApi } from '@/lib/api/endpoints';
import type { ModelRequest } from '@/lib/api/types';

/** The idea and what it is compared with. The last answer stays on screen while a new one loads. */
export function useModel(request: ModelRequest) {
  return useQuery({
    queryKey: ['investment-model', request],
    queryFn: () => investmentScenariosApi.model(request),
    enabled: request.items.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60 * 60 * 1000,
  });
}
