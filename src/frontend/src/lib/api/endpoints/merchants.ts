/**
 * Merchants API
 * The merchants on the user's transactions, one merchant's figures, and sorting old notes
 */

import { apiClient } from '../client';
import type { Merchant, MerchantDetail, NoteSuggestion } from '../types/base';
import type { NoteChange } from '../types/requests';

interface DataResponse<T> {
    success: boolean;
    message: string;
    data: T;
}

export const merchantsApi = {
    getAll: async () => (await apiClient.get<DataResponse<Merchant[]>>('/merchants/')).data.data,

    getOne: async (name: string, baseCurrency: string) =>
        (await apiClient.get<DataResponse<MerchantDetail>>('/merchants/detail', { name, base_currency: baseCurrency })).data.data,

    /** `merged` is true when the new name already belonged to another merchant. */
    rename: async (name: string, newName: string) =>
        (await apiClient.post<{ name: string; merged: boolean }>('/merchants/rename', { name, new_name: newName })).data,

    getOldNotes: async () => (await apiClient.get<DataResponse<NoteSuggestion[]>>('/merchants/old-notes')).data.data,

    sortOldNotes: async (changes: NoteChange[]) =>
        (await apiClient.post<{ transactions_changed: number }>('/merchants/old-notes', { changes })).data,
};
