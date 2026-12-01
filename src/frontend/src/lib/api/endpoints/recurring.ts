import { apiClient } from '../client';
import type { Recurring } from '../types/base';
import type {
    RecurringCandidatesResponse,
    RecurringLinkResponse,
    RecurringNotificationsResponse,
    RecurringResponse,
    RecurringSuccessResponse,
} from '../types/responses';
import type { CreateRecurringRequest, ToggleRecurringRequest, UpdateRecurringRequest } from '../types/requests';

export const recurringApi = {
    getAll: async (params?: { base_currency?: string; include_inactive?: boolean }) => {
        const response = await apiClient.get<RecurringResponse>(
            '/recurring/',
            params as Record<string, string | boolean | undefined>
        );
        return response.data;
    },

    create: async (data: CreateRecurringRequest) => {
        const response = await apiClient.post<RecurringSuccessResponse>('/recurring/', data);
        return response.data;
    },

    update: async (id: string, data: UpdateRecurringRequest) => {
        const response = await apiClient.put<RecurringSuccessResponse>(`/recurring/${id}`, data);
        return response.data;
    },

    delete: async (id: string) => {
        const response = await apiClient.delete<RecurringSuccessResponse>(`/recurring/${id}`);
        return response.data;
    },

    post: async (id: string) => {
        const response = await apiClient.post<RecurringSuccessResponse>(`/recurring/${id}/post`, {});
        return response.data;
    },

    toggle: async (id: string, data: ToggleRecurringRequest) => {
        const response = await apiClient.patch<RecurringSuccessResponse>(`/recurring/${id}`, data);
        return response.data;
    },

    /**
     * Auto-posted or matched occurrences not yet dismissed, from the last `days` days (backend
     * default 7). With recurring matching on, the backend matches first, so this also returns
     * the occurrences it needs the user to decide on.
     */
    getNotifications: async () => {
        const response = await apiClient.get<RecurringNotificationsResponse>('/recurring/notifications');
        return response.data;
    },

    ackNotification: async (postingId: string) => {
        const response = await apiClient.post<RecurringSuccessResponse>(`/recurring/notifications/${postingId}/ack`, {});
        return response.data;
    },

    ackAllNotifications: async () => {
        const response = await apiClient.post<RecurringSuccessResponse>('/recurring/notifications/ack-all', {});
        return response.data;
    },

    /** Undo a match: the transaction stays, the occurrence is open again. */
    unlink: async (postingId: string) => {
        const response = await apiClient.post<RecurringSuccessResponse>(`/recurring/notifications/${postingId}/unlink`, {});
        return response.data;
    },

    /** Transactions that could be the template's current occurrence, best first. */
    getCandidates: async (id: string) => {
        const response = await apiClient.get<RecurringCandidatesResponse>(`/recurring/${id}/candidates`);
        return response.data;
    },

    link: async (id: string, transactionId: string) => {
        const response = await apiClient.post<RecurringLinkResponse>(`/recurring/${id}/link`, { transaction_id: transactionId });
        return response.data;
    },

    /** It didn't happen this time: move on to the next occurrence. */
    skip: async (id: string) => {
        const response = await apiClient.post<RecurringSuccessResponse>(`/recurring/${id}/skip`, {});
        return response.data;
    },
};
