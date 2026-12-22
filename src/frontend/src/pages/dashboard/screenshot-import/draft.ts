import { tagsApi } from '@/lib/api/endpoints';
import type { DraftTransaction, FieldSource, Tag } from '@/lib/api/types';
import type { CreateTransactionRequest } from '@/lib/api/types/requests';
import { parseDecimalInput } from '../transactions/helpers';

// Select value meaning "no savings fund" -- Radix Select can't use an empty string as a value.
export const NO_FUND = 'none';

// The fields the review UI lets a user fix. Matches the backend's DraftTransactionData minus
// currency -- a transaction is always in its account's currency, so that isn't editable here.
const REVIEW_FIELDS = ['amount', 'date', 'merchant', 'account_id_fk', 'category_id_fk'] as const;

// "Keep as is" in the apply-to-all selects.
export const KEEP = '';

/**
 * A draft transaction, flattened into editable strings for form inputs. Seeded from the
 * extraction response; edits here are local until the user imports (or cancels) them.
 */
export interface EditableDraft {
  amount: string;
  /**
   * Currency read off the screenshot, or null when the backend only inherited it from the
   * account. Display-only: used to warn when it differs from the chosen account's currency.
   */
  screenshot_currency: string | null;
  date: string;
  account_id_fk: string;
  category_id_fk: string;
  merchant: string;
  /** Null unless the instructions asked for a label; then it is editable. */
  notes: string | null;
  savings_fund_id_fk: string;
  tags: number[];
  /** Tag names to create at import time (asked for in the instructions, or typed in review). */
  new_tag_names: string[];
  warnings: string[];
  field_sources: Partial<Record<string, FieldSource>>;
}

/** The "Apply to all" bar's own form state. KEEP means "leave that field alone". */
export interface BulkEdit {
  account_id_fk: string;
  category_id_fk: string;
  savings_fund_id_fk: string;
  tags: number[];
  new_tag_names: string[];
}

export const EMPTY_BULK: BulkEdit = {
  account_id_fk: KEEP,
  category_id_fk: KEEP,
  savings_fund_id_fk: KEEP,
  tags: [],
  new_tag_names: [],
};

export function toEditableDraft(draft: DraftTransaction): EditableDraft {
  return {
    amount: draft.amount !== null ? String(draft.amount) : '',
    screenshot_currency: draft.field_sources.currency === 'model' ? draft.currency : null,
    date: draft.date ?? '',
    account_id_fk: draft.account_id_fk ?? '',
    category_id_fk: draft.category_id_fk !== null ? String(draft.category_id_fk) : '',
    merchant: draft.merchant ?? '',
    notes: draft.notes,
    savings_fund_id_fk: draft.savings_fund_id_fk ?? '',
    tags: draft.tags ?? [],
    new_tag_names: draft.new_tag_names ?? [],
    warnings: draft.warnings ?? [],
    field_sources: draft.field_sources,
  };
}

export function draftNeedsReview(draft: EditableDraft): boolean {
  return REVIEW_FIELDS.some((field) => draft.field_sources[field] === 'none');
}

export function draftIsReadyToImport(draft: EditableDraft): boolean {
  return (
    parseDecimalInput(draft.amount) !== null &&
    draft.date !== '' &&
    draft.account_id_fk !== '' &&
    draft.category_id_fk !== ''
  );
}

/** Case-insensitive key for matching tag names ("vacation" is the same tag as "Vacation"). */
export function tagKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

/**
 * `newTagIds` maps tagKey(name) -> id for the tags created just before import, so each draft's
 * pending names resolve to real ids.
 */
export function buildImportPayload(drafts: EditableDraft[], newTagIds: Map<string, number>): CreateTransactionRequest[] {
  return drafts.map((draft) => {
    const tags = [...draft.tags];
    for (const name of draft.new_tag_names) {
      const id = newTagIds.get(tagKey(name));
      if (id !== undefined && !tags.includes(id)) tags.push(id);
    }
    return {
      account_id_fk: draft.account_id_fk,
      category_id_fk: Number(draft.category_id_fk),
      amount: parseDecimalInput(draft.amount) ?? 0,
      date: draft.date,
      merchant: draft.merchant.trim() || null,
      notes: draft.notes?.trim() || null,
      savings_fund_id_fk: draft.savings_fund_id_fk || null,
      tags,
    };
  });
}

/**
 * Create every pending tag name across the drafts (once each, case-insensitively), reusing any
 * that already exist by now. Throws with the failing name so the caller can abort the import.
 */
export async function createPendingTags(drafts: EditableDraft[], existing: Tag[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const tag of existing) ids.set(tagKey(tag.tag_name), tag.tags_id_pk);

  const pending = new Map<string, string>();
  for (const draft of drafts) {
    for (const name of draft.new_tag_names) {
      const key = tagKey(name);
      if (key && !ids.has(key) && !pending.has(key)) pending.set(key, name.trim());
    }
  }

  for (const [key, name] of pending) {
    try {
      const created = (await tagsApi.create({ tag_name: name })).data?.[0];
      if (!created) throw new Error('empty response');
      ids.set(key, created.tags_id_pk);
    } catch {
      throw new TagCreateError(name);
    }
  }
  return ids;
}

export class TagCreateError extends Error {
  constructor(public tagName: string) {
    super(`Couldn't create tag "${tagName}"`);
  }
}
