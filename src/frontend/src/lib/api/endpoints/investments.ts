import { apiClient } from '../client';
import type {
  HoldingCreateRequest,
  HoldingDetailResponse,
  HoldingSetting,
  HoldingUpdateRequest,
  InvestmentPerformanceResponse,
  InvestmentSpan,
  InvestmentsResponse,
  MovesLikeResponse,
} from '../types/investmentHoldings';

/** Every call returns the backend's own body ({data, success, message}). */
export const investmentsApi = {
  getOverview: async (currency: string) =>
    (await apiClient.get<InvestmentsResponse>('/investments/', { currency })).data,

  getPerformance: async (params: {
    span: InvestmentSpan;
    currency: string;
    benchmark: string;
    /** Fraction; null = the backend's default for the currency. */
    riskFreeRate: number | null;
  }) =>
    (await apiClient.get<InvestmentPerformanceResponse>('/investments/performance', {
      span: params.span,
      currency: params.currency,
      benchmark: params.benchmark,
      risk_free_rate: params.riskFreeRate ?? undefined,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })).data,

  guessMovesLike: async (name: string, ticker: string | null) =>
    (await apiClient.get<MovesLikeResponse>('/investments/moves-like', { name, ticker: ticker ?? undefined })).data,

  getHolding: async (id: string) =>
    (await apiClient.get<HoldingDetailResponse>(`/investments/holdings/${id}`)).data,

  createHolding: (payload: HoldingCreateRequest) => apiClient.post('/investments/holdings', payload),

  updateHolding: (id: string, payload: HoldingUpdateRequest) => apiClient.put(`/investments/holdings/${id}`, payload),

  deleteHolding: (id: string) => apiClient.delete(`/investments/holdings/${id}`),

  updateSettings: (holdings: HoldingSetting[]) => apiClient.put('/investments/settings', { holdings }),
};
