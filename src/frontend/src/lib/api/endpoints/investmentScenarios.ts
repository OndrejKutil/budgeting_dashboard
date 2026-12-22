import { apiClient } from '../client';
import type { IndexHistory } from '../types/investments';

export const investmentScenariosApi = {
    getIndexHistory: async (currency: string) =>
        (await apiClient.get<{ data: IndexHistory; success: boolean; message: string }>(
            '/investments/index-history', { currency }
        )).data.data,
};
