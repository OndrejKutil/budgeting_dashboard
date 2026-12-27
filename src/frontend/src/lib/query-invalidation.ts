import type { QueryClient } from '@tanstack/react-query';

/**
 * Every cached query whose numbers are computed from transactions. With the global 5-minute
 * staleTime (App.tsx), anything missing here keeps showing old figures after a write -- that is
 * how account balances stayed stale after adding a transaction.
 */
const TRANSACTION_DERIVED_KEYS = [
  'transactions',
  'transactions-summary',
  'merchants',
  'summary',
  'accounts',
  'net-worth',
  'funds',
  'monthly-analytics',
  'spending-forecast',
  'yearly-analytics',
  'yearly-heatmap',
  'yearly-worth',
  'cashflow',
  'emergency-fund',
  // Each auto-post notification embeds its transaction; deleting the transaction removes it.
  'recurring-notifications',
  // The import list (Import -> Your imports): every import writes transactions, undo deletes them.
  'imports',
  // Parts of expenses and the payments linked to transactions.
  'shared-costs',
] as const;

/**
 * Call after any write that creates, changes or deletes transactions (the transaction form,
 * transfers, fund withdrawals, posting a recurring template, screenshot import). Visible queries
 * refetch at once; the rest refetch the next time they are shown.
 */
export function invalidateTransactionData(queryClient: QueryClient) {
  for (const key of TRANSACTION_DERIVED_KEYS) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
  // Budget actuals depend on transactions too, but the Budget Maker autosaves local edits:
  // only mark it stale so it reloads when next opened, never refetch it underneath an editor.
  queryClient.invalidateQueries({ queryKey: ['budget'], refetchType: 'none' });
}
