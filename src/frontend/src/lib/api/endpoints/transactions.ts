/**
 * Transactions API
 * Handles transaction-related operations
 */

import { apiClient } from '../client';
import type { DescriptionIndexEntry, Transaction } from '../types/base';
import type { TransactionsResponse, TransactionYearsResponse } from '../types/responses';

import type { CreateTransactionRequest, UpdateTransactionRequest } from '../types/requests';

interface TransactionSummaryResponse {
    success: boolean;
    message: string;
    count: number;
    /** Already converted into `base_currency` by the backend. */
    total_amount: number;
    base_currency: string;
    /** With `by_day`: net per YYYY-MM-DD in base_currency, transfers (exclude type) left out. */
    day_totals?: Record<string, number> | null;
}

/**
 * The id filters (category_id, account_id, savings_fund_id, category_type, tag_id) each
 * accept a comma-separated list — the transactions page's pickers are multi-select and
 * the backend expands them with IN. A single value needs no special casing.
 */
type TransactionFilterParams = {
    start_date?: string;
    end_date?: string;
    category_id?: string;
    account_id?: string;
    savings_fund_id?: string;
    transaction_id?: string;
    /** Exact names, each percent-encoded because a name may contain a comma. */
    merchant?: string;
    /** Looks in merchants and notes. */
    search?: string;
    category_type?: string;
    min_amount?: number;
    max_amount?: number;
    tag_id?: string;
    /** Only the transactions created by one statement import. */
    import_batch_id?: string;
    /** true = only one-offs, false = only the others. */
    one_off?: boolean;
    /**
     * Comma-separated YYYY-MM list. Disjoint months (Jan + Mar) are not a date range, so
     * they ride alongside start_date/end_date rather than replacing them.
     */
    months?: string;
    limit?: number;
    offset?: number;
};

export const transactionsApi = {
    /** Past descriptions with how they were filed, for on-device suggestions. */
    getDescriptionIndex: async () => {
        const response = await apiClient.get<{ success: boolean; message: string; data: DescriptionIndexEntry[] }>(
            '/transactions/description-index',
        );
        return response.data;
    },

    getYears: async () => {
        const response = await apiClient.get<TransactionYearsResponse>('/transactions/years');
        return response.data;
    },

    getAll: async (params?: TransactionFilterParams) => {
        const response = await apiClient.get<TransactionsResponse>(
            '/transactions/',
            params as Record<string, string | number | undefined>
        );
        return response.data;
    },

    getSummary: async (params?: Omit<TransactionFilterParams, 'limit' | 'offset'> & { base_currency?: string; by_day?: boolean }) => {
        const response = await apiClient.get<TransactionSummaryResponse>(
            '/transactions/summary',
            params as Record<string, string | number | undefined>
        );
        return response.data;
    },

    create: async (transaction: CreateTransactionRequest) => {
        const response = await apiClient.post<{ success: boolean; message: string; data: Transaction[] }>(
            '/transactions/',
            transaction
        );
        return response.data;
    },

    update: async (transactionId: string, transaction: UpdateTransactionRequest) => {
        const response = await apiClient.put<{ success: boolean; message: string; data: Transaction[] }>(
            `/transactions/${transactionId}`,
            transaction
        );
        return response.data;
    },

    /** Mark several transactions as one-offs, or take the mark off. */
    markOneOff: async (transactionIds: string[], isOneOff: boolean) => {
        const response = await apiClient.put<{ success: boolean; message: string }>(
            '/transactions/one-off',
            { transaction_ids: transactionIds, is_one_off: isOneOff }
        );
        return response.data;
    },

    delete: async (transactionId: string, options: { keepalive?: boolean } = {}) => {
        const response = await apiClient.delete<{ success: boolean; message: string }>(
            `/transactions/${transactionId}`,
            options
        );
        return response.data;
    },
};
