import assert from 'node:assert/strict';
import test from 'node:test';

import type { Transaction } from '@/lib/api/types';
import { oneOffGroups } from './one-off.ts';

const tx = (id: string, type: string, extra: Partial<Transaction> = {}) =>
  ({ id_pk: id, notes: type, is_one_off: false, ...extra }) as Transaction;
const typeOf = (t: Transaction) => (t.notes === 'withdrawal' ? 'income' : t.notes ?? undefined);
const isWithdrawal = (t: Transaction) => t.notes === 'withdrawal';
const ids = (day: Transaction[], id: string | null, type: string | undefined, marked: boolean) =>
  oneOffGroups(day, { id, type, marked }, typeOf, isWithdrawal).map((g) => [g.key, g.transactions.map((t) => t.id_pk)]);

const DAY = [
  tx('payout', 'income'), tx('s1', 'saving'), tx('s2', 'saving', { is_one_off: true }), tx('i1', 'investment'),
  tx('w1', 'withdrawal'), tx('w2', 'withdrawal', { linked_transaction_id_fk: 'laptop' }), tx('laptop', 'expense'),
];

test('an income takes the savings and investments of its day', () => {
  assert.deepEqual(ids(DAY, 'payout', 'income', true), [['saving', ['s1']], ['investment', ['i1']]]);
});

test('unmarking offers only what is marked', () => {
  assert.deepEqual(ids(DAY, 'payout', 'income', false), [['saving', ['s2']]]);
});

test('a purchase takes withdrawals, but not those that paid for another one', () => {
  assert.deepEqual(ids(DAY, 'laptop', 'expense', true), [['withdrawal', ['w1', 'w2']]]);
  assert.deepEqual(ids(DAY, 'other', 'expense', true), [['withdrawal', ['w1']]]);
  assert.deepEqual(ids(DAY, null, 'expense', true), [['withdrawal', ['w1']]]);
});

test('a saving on its own offers nothing', () => {
  assert.deepEqual(ids(DAY, 's1', 'saving', true), []);
  assert.deepEqual(ids(DAY, null, undefined, true), []);
});
