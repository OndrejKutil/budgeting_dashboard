/** Shared costs: who owes the user, whom the user owes, and payment requests. */

import { apiClient } from '../client';
import type {
  OwedCostRequest,
  PaybackRequest,
  PaybackSuggestion,
  PaymentDetails,
  PaymentRequest,
  SharedOverview,
  SharedPerson,
  SharedPersonDetail,
} from '../types/sharedCosts';

interface Envelope<T> {
  success: boolean;
  message: string;
  data: T;
}

export const sharedCostsApi = {
  getOverview: async () => (await apiClient.get<Envelope<SharedOverview>>('/shared-costs/')).data.data,

  getPerson: async (personId: string) =>
    (await apiClient.get<Envelope<SharedPersonDetail>>(`/shared-costs/people/${personId}`)).data.data,

  renamePerson: async (personId: string, name: string) =>
    (await apiClient.put<Envelope<SharedPerson>>(`/shared-costs/people/${personId}`, { person_name: name })).data.data,

  deletePerson: async (personId: string) => {
    await apiClient.delete(`/shared-costs/people/${personId}`);
  },

  addOwed: async (cost: OwedCostRequest) =>
    (await apiClient.post<Envelope<SharedPerson>>('/shared-costs/owed', cost)).data.data,

  deleteOwed: async (sharedCostId: string) => {
    await apiClient.delete(`/shared-costs/owed/${sharedCostId}`);
  },

  getPaymentRequest: async (personId: string, currency: string) =>
    (await apiClient.get<Envelope<PaymentRequest>>(`/shared-costs/people/${personId}/request`, { currency })).data.data,

  getPaymentDetails: async () =>
    (await apiClient.get<Envelope<PaymentDetails | null>>('/shared-costs/payment-details')).data.data,

  /** `account` is an IBAN or a Czech account number; the answer holds the IBAN. */
  savePaymentDetails: async (details: { account: string; payee_name: string | null }) =>
    (await apiClient.put<Envelope<PaymentDetails>>('/shared-costs/payment-details', details)).data.data,

  recordPayback: async (payback: PaybackRequest) => {
    await apiClient.post('/shared-costs/paybacks', payback);
  },

  undoPayback: async (paybackId: string) => {
    await apiClient.delete(`/shared-costs/paybacks/${paybackId}`);
  },

  getPaybackSuggestions: async (params: { amount: number; currency: string; date: string }) =>
    (await apiClient.get<Envelope<PaybackSuggestion[]>>('/shared-costs/payback-suggestions', params)).data.data,
};
