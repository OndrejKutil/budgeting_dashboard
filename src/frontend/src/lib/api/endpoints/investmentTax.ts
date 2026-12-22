import { apiClient } from '../client';
import type { TaxOverview } from '../types/investments';
import type { T212ConnectionRequest } from '../types/requests';

export const investmentTaxApi = {
    getOverview: async () =>
        (await apiClient.get<{ data: TaxOverview }>('/investments/tax/overview')).data.data,

    /** Trading 212 history exports; files may overlap. */
    uploadOrders: async (files: File[]) => {
        const formData = new FormData();
        for (const file of files) formData.append('files', file);
        return (await apiClient.postForm<{ data: { found: number; added: number } }>(
            '/investments/tax/orders/upload', formData
        )).data.data;
    },

    /** Replaces the stored Trading 212 key, or adds the first one, and keeps recorded history. */
    replaceKey: async (payload: T212ConnectionRequest) =>
        (await apiClient.put<{ success: boolean }>('/investments/tax/t212-key', payload)).data,
};
