import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { Account, Category, Transaction } from '@/lib/api/types';
import { transactionsApi } from '@/lib/api/endpoints/transactions';
import { FUND_WITHDRAWAL_CATEGORY } from '@/lib/system-categories';
import type { TransactionFormData } from './helpers';
import { oneOffGroups, type OneOffGroupKey } from '@/lib/one-off';

export interface OneOffChoice {
  key: OneOffGroupKey;
  count: number;
  /** Null when the transactions are in different currencies. */
  total: number | null;
  currency: string;
  checked: boolean;
}

export interface OneOffMarking {
  /** Whether what is being entered can be a one-off at all. */
  available: boolean;
  /** What else to mark, or to unmark when the mark is being taken off. */
  choices: OneOffChoice[];
  toggle: (key: OneOffGroupKey) => void;
  /** Applies the choices; false when that failed. */
  saveAlso: () => Promise<boolean>;
}

interface Options {
  open: boolean;
  available: boolean;
  /** The row being edited; null when creating. */
  transaction: Transaction | null;
  formData: TransactionFormData;
  categoryMap: Record<number, Category>;
  accountMap: Record<string, Account>;
}

/** The one-off switch of the transaction form, with what belongs to it on the same day. */
export function useOneOff({ open, available, transaction, formData, categoryMap, accountMap }: Options): OneOffMarking {
  const marked = formData.is_one_off;
  const active = open && available && (marked || !!transaction?.is_one_off);
  const day = formData.date.slice(0, 10);

  const { data: sameDay = [] } = useQuery({
    queryKey: ['transactions', 'same-day', day],
    queryFn: async () => (await transactionsApi.getAll({ start_date: day, end_date: day, limit: 200 })).data,
    enabled: active,
  });

  // Offered as checked when the switch was just flipped. Opening a transaction that already has the
  // mark offers the rest of its day unchecked, or every later edit would mark it.
  const byDefault = marked !== !!transaction?.is_one_off;
  const [flipped, setFlipped] = useState<OneOffGroupKey[]>([]);
  useEffect(() => setFlipped([]), [open, marked, day]);
  const isChecked = (key: OneOffGroupKey) => byDefault !== flipped.includes(key);

  const groups = active
    ? oneOffGroups(
        sameDay,
        { id: transaction?.id_pk ?? null, type: categoryMap[Number(formData.category_id_fk)]?.type, marked },
        (tx) => categoryMap[tx.category_id_fk]?.type,
        (tx) => categoryMap[tx.category_id_fk]?.category_name === FUND_WITHDRAWAL_CATEGORY,
      )
    : [];

  return {
    available,
    choices: groups.map(({ key, transactions }) => {
      const currencies = new Set(transactions.map((tx) => accountMap[tx.account_id_fk]?.currency ?? 'CZK'));
      return {
        key,
        count: transactions.length,
        total: currencies.size === 1 ? transactions.reduce((sum, tx) => sum + tx.amount, 0) : null,
        currency: [...currencies][0],
        checked: isChecked(key),
      };
    }),
    toggle: (key) => setFlipped((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key])),
    saveAlso: async () => {
      const ids = groups.filter((group) => isChecked(group.key)).flatMap((group) => group.transactions.map((tx) => tx.id_pk));
      if (ids.length === 0) return true;
      try {
        await transactionsApi.markOneOff(ids, marked);
        return true;
      } catch {
        return false; // The transaction itself is saved, so the form must not offer to save it again.
      }
    },
  };
}
