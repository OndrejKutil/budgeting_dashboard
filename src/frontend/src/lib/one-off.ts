import type { Transaction } from '@/lib/api/types';

export type OneOffGroupKey = 'saving' | 'investment' | 'withdrawal';

/** Transactions of the same day that belong with a one-off, offered as one checkbox. */
export interface OneOffGroup {
  key: OneOffGroupKey;
  transactions: Transaction[];
}

interface Edited {
  /** Null while adding. */
  id: string | null;
  /** The type of its category. */
  type: string | undefined;
  /** The transaction is (being) marked. */
  marked: boolean;
}

/**
 * What to mark together with a one-off, or unmark together with one that no longer is.
 *
 * - An income that was moved on: the savings and investments of that day. Left unmarked, they
 *   would count against an income that isn't there.
 * - A purchase: the withdrawals from funds that day, except those that paid for another purchase.
 */
export function oneOffGroups(
  sameDay: Transaction[],
  edited: Edited,
  typeOf: (transaction: Transaction) => string | undefined,
  isWithdrawal: (transaction: Transaction) => boolean,
): OneOffGroup[] {
  const others = sameDay.filter((tx) => tx.id_pk !== edited.id && !!tx.is_one_off !== edited.marked);
  const groups: OneOffGroup[] = edited.type === 'income'
    ? (['saving', 'investment'] as const).map((key) => ({ key, transactions: others.filter((tx) => typeOf(tx) === key) }))
    : edited.type === 'expense'
      ? [{
          key: 'withdrawal',
          transactions: others.filter((tx) => isWithdrawal(tx)
            && (!tx.linked_transaction_id_fk || tx.linked_transaction_id_fk === edited.id)),
        }]
      : [];
  return groups.filter((group) => group.transactions.length > 0);
}
