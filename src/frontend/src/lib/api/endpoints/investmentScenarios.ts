import { apiClient } from '../client';
import type { IndexHistory, ModelData, ModelRequest, StockMatch } from '../types/investments';

export const investmentScenariosApi = {
    getIndexHistory: async (currency: string) =>
        (await apiClient.get<{ data: IndexHistory; success: boolean; message: string }>(
            '/investments/index-history', { currency }
        )).data.data,
    searchStocks: async (query: string) =>
        (await apiClient.get<{ data: StockMatch[]; success: boolean; message: string }>(
            '/investments/stock-search', { q: query }
        )).data.data,
    model: async (request: ModelRequest) =>
        (await apiClient.post<{ data: ModelData; success: boolean; message: string }>(
            '/investments/model', request
        )).data.data,
};
