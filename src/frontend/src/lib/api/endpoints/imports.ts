import { apiClient } from '../client';
import type { ImportBatchDeleteResponse, ImportBatchesResponse } from '../types/responses';

/** Past imports of every kind (bank file, screenshot, AI app). */
export const importsApi = {
    /** Finished imports, newest first. */
    list: async () => {
        const response = await apiClient.get<ImportBatchesResponse>('/imports/');
        return response.data;
    },

    /** Undo one import: deletes its transactions (edited ones too) and the import. */
    undo: async (batchId: string) => {
        const response = await apiClient.delete<ImportBatchDeleteResponse>(`/imports/${batchId}`);
        return response.data;
    },
};
