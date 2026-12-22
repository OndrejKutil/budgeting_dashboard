import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useUser } from '@/contexts/user-context';
import { investmentsApi } from '@/lib/api/endpoints';
import type { IndexKey, InvestmentPerformance, InvestmentSpan } from '@/lib/api/types';
import { isIndexKey } from './helpers';

export function useInvestmentsQuery(currency: string) {
  return useQuery({
    queryKey: ['investments', 'overview', currency],
    queryFn: async () => {
      const data = (await investmentsApi.getOverview(currency)).data;
      // A reply without holdings must show as an error, never as "nothing here yet".
      if (!data || !Array.isArray(data.holdings) || !data.t212) throw new Error('Unexpected response from the server.');
      return data;
    },
    placeholderData: keepPreviousData,
  });
}

export type PerformanceQuery = UseQueryResult<InvestmentPerformance>;

export function usePerformanceQuery(
  options: { span: InvestmentSpan; currency: string; benchmark: IndexKey; riskFreeRate: number | null },
  enabled: boolean,
): PerformanceQuery {
  return useQuery({
    queryKey: ['investments', 'performance', options],
    queryFn: async () => {
      const data = (await investmentsApi.getPerformance(options)).data;
      if (!data || !Array.isArray(data.series) || !Array.isArray(data.income)) {
        throw new Error('Unexpected response from the server.');
      }
      return data;
    },
    enabled,
    // Another period keeps the current line (dimmed) until the new one arrives.
    placeholderData: keepPreviousData,
    // A failure has its own Retry button; three silent retries would only hold the skeleton up.
    retry: 1,
  });
}

/** Everything that shows holdings or their value, reloaded after a change to them. */
export function useRefreshInvestments() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ['investments', 'trading212', 'net-worth']) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
}

/** The index to compare with and the risk-free rate, both saved to the profile. */
export function usePerformanceSettings() {
  const { profile, updateProfile } = useUser();
  const metadata = profile?.user_metadata ?? null;
  const saved = {
    benchmark: isIndexKey(metadata?.t212_benchmark) ? metadata.t212_benchmark : 'all_world',
    riskFreeRate: typeof metadata?.t212_risk_free_rate === 'number' ? metadata.t212_risk_free_rate : null,
  } as const;
  // Shows a choice at once, before the save comes back; a failed save (updateProfile reports it) undoes it.
  const [benchmarkChoice, setBenchmarkChoice] = useState<IndexKey>();
  const [riskFreeChoice, setRiskFreeChoice] = useState<number | null>();

  return {
    benchmark: benchmarkChoice ?? saved.benchmark,
    riskFreeRate: riskFreeChoice === undefined ? saved.riskFreeRate : riskFreeChoice,
    setBenchmark: (key: IndexKey) => {
      setBenchmarkChoice(key);
      updateProfile({ t212_benchmark: key }).catch(() => setBenchmarkChoice(undefined));
    },
    setRiskFreeRate: (rate: number | null) => {
      setRiskFreeChoice(rate);
      updateProfile({ t212_risk_free_rate: rate }).catch(() => setRiskFreeChoice(undefined));
    },
  };
}

export type PerformanceSettings = ReturnType<typeof usePerformanceSettings>;
