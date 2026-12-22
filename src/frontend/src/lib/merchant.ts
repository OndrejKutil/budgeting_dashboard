/**
 * Merchant suggestions for the add-transaction dialog, matched on the device against the
 * index from GET /transactions/description-index (fetched once per session).
 *
 * `normalizeMerchant` mirrors backend/helper/merchant_history.normalize_merchant exactly: the
 * index carries the backend's key for every merchant (and for every note from before the merchant
 * field), and what you type has to be turned into the same key to find it. Change both together.
 */

import type { DescriptionIndexEntry } from './api/types/base';

/** Same thresholds as the import's "apply without asking" rule (merchant_history.py). */
export const SUGGEST_MIN_COUNT = 2;
export const SUGGEST_MIN_SHARE = 0.7;

const NOISE_TOKENS = new Set([
  'sro', 'as', 'spol', 'ltd', 'gmbh', 'inc', 'llc', 'cz', 'cr', 'praha', 'prague',
  'sumup', 'sum', 'up', 'gopay', 'comgate', 'payu', 'www', 'com',
]);

export function normalizeMerchant(text: string | null | undefined): string {
  if (!text) return '';
  let ascii = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  ascii = ascii.replace(/\.(?:cz|sk|com|eu|de|net|org)\b/g, ' ');
  ascii = ascii.replace(/\b(?:[a-z]\.)+[a-z]?\b/g, (match) => match.replace(/\./g, ''));
  return ascii
    .replace(/[^a-z]+/g, ' ')
    .split(' ')
    .filter((token) => token.length >= 2 && !NOISE_TOKENS.has(token))
    .join(' ');
}

/** The id with at least SUGGEST_MIN_SHARE of the (recency-weighted) total, if any. */
function dominant(weights: Record<string, number>): string | null {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) return null;
  const [id, weight] = entries.reduce((best, entry) => (entry[1] > best[1] ? entry : best));
  return weight / total >= SUGGEST_MIN_SHARE ? id : null;
}

/** The same spelling apart from case, accents and spacing (backend helper/merchants.spelling_key). */
export function spellingKey(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

/** Your own name for the merchant typed: "BILLA PRAHA 6" is stored as "Billa" once that is its alias. */
export function canonicalMerchant(index: DescriptionIndexEntry[], text: string): string {
  const typed = text.trim();
  const key = spellingKey(typed);
  const merchants = index.filter((entry) => entry.is_merchant);
  const match = merchants.find((entry) => spellingKey(entry.text) === key)
    ?? merchants.find((entry) => entry.aliases.some((alias) => spellingKey(alias) === key));
  return match ? match.text : typed;
}

export interface DescriptionSuggestion {
  entry: DescriptionIndexEntry;
  categoryId: string | null;
  accountId: string | null;
}

/**
 * What to fill in for a merchant or note, from an exact (normalized) match only -- a fuzzy match
 * may populate the list, never the fields. Null below SUGGEST_MIN_COUNT earlier uses.
 */
export function suggestFor(index: DescriptionIndexEntry[], text: string): DescriptionSuggestion | null {
  const key = normalizeMerchant(text);
  if (!key) return null;
  const entry = index.find((candidate) => candidate.key === key)
    ?? index.find((candidate) => candidate.aliases.some((alias) => normalizeMerchant(alias) === key));
  if (!entry || entry.count < SUGGEST_MIN_COUNT) return null;
  const categoryId = dominant(entry.categories);
  const accountId = dominant(entry.accounts);
  return categoryId || accountId ? { entry, categoryId, accountId } : null;
}

/**
 * Past merchants and old notes for the list under the field: every typed word must start a word of
 * the name or of one of its aliases, so "bag bou" finds "Bageterie Boulevard". Merchants come
 * before old notes, then ones that start with what you typed, then the most used.
 */
export function searchDescriptions(index: DescriptionIndexEntry[], query: string, limit = 6): DescriptionIndexEntry[] {
  // Lighter than normalizeMerchant: a single typed letter, or a word that happens to be noise
  // ("as", "up"), must still narrow the list while you're mid-word.
  const typed = query.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (typed.length === 0) return [];
  const raw = query.trim().toLowerCase();
  const matches: { entry: DescriptionIndexEntry; starts: boolean }[] = [];
  for (const entry of index) {
    const words = `${entry.key} ${spellingKey([entry.text, ...entry.aliases].join(' '))}`.split(/[^a-z]+/);
    if (!typed.every((part) => words.some((word) => word.startsWith(part)))) continue;
    matches.push({ entry, starts: entry.key.startsWith(typed[0]) });
  }
  return matches
    .filter(({ entry }) => entry.text.toLowerCase() !== raw)
    .sort((a, b) => Number(b.entry.is_merchant) - Number(a.entry.is_merchant)
      || Number(b.starts) - Number(a.starts)
      || b.entry.count - a.entry.count)
    .slice(0, limit)
    .map(({ entry }) => entry);
}
