import type { SharedPartRequest, Transaction } from '@/lib/api/types';
import type { DashboardTranslationKey } from '@/lib/i18n';
import { sameName } from '../shared-costs/helpers';
import { parseDecimalInput } from './helpers';

/** One person's row in the form. A person picked from the list has an id, a new one just a name. */
export interface SharedPartDraft {
  key: string;
  personId?: string;
  name: string;
  amount: string;
}

export const newPart = (): SharedPartDraft => ({ key: crypto.randomUUID(), name: '', amount: '' });

/** The rows for an expense that is already shared; null when it isn't. */
export function draftsFrom(transaction: Transaction): SharedPartDraft[] | null {
  if (!transaction.shared_parts?.length) return null;
  return transaction.shared_parts.map((part) => ({
    key: part.person_id,
    personId: part.person_id,
    name: part.person_name,
    amount: String(part.amount),
  }));
}

/** Rounded to cents; 0 while nothing usable is typed. */
export function partAmount(part: SharedPartDraft): number {
  return Math.round((parseDecimalInput(part.amount) ?? 0) * 100) / 100;
}

export const partsTotal = (parts: SharedPartDraft[]) =>
  Math.round(parts.reduce((sum, part) => sum + partAmount(part), 0) * 100) / 100;

/** The same amount for everyone, the user included, who also takes the odd cent. */
export function splitEvenly(parts: SharedPartDraft[], total: number): SharedPartDraft[] {
  const each = Math.floor((Math.abs(total) * 100) / (parts.length + 1)) / 100;
  return parts.map((part) => ({ ...part, amount: String(each) }));
}

export function partsProblem(parts: SharedPartDraft[], total: number): DashboardTranslationKey | null {
  if (parts.some((part) => !part.name.trim() || partAmount(part) <= 0)) return 'pages.sharedCosts.partsIncomplete';
  if (parts.some((part, i) => parts.some((other, j) => j < i && sameName(part.name, other.name)))) return 'pages.sharedCosts.partsTwice';
  if (partsTotal(parts) > Math.abs(total)) return 'pages.sharedCosts.partsTooHigh';
  return null;
}

export const partsPayload = (parts: SharedPartDraft[]): SharedPartRequest[] =>
  parts.map((part) => ({
    ...(part.personId ? { person_id: part.personId } : { person_name: part.name.trim() }),
    amount: partAmount(part),
  }));
