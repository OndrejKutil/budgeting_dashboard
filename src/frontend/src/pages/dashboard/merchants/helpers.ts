import type { NoteSuggestion } from '@/lib/api/types';

export const MERCHANTS_KEY = ['merchants'] as const;
export const OLD_NOTES_KEY = ['merchants', 'old-notes'] as const;

/** One row of the page that sorts old notes, as it is being edited. */
export interface NoteRow {
  note: string;
  count: number;
  merchant: string;
  newNote: string;
  ticked: boolean;
}

export function toNoteRow({ note, count, merchant, new_note }: NoteSuggestion): NoteRow {
  return { note, count, merchant: merchant ?? '', newNote: new_note ?? '', ticked: merchant !== null };
}

/** A note without a merchant has nothing to save, so naming one ticks the row and clearing it unticks it. */
export function withMerchant(row: NoteRow, merchant: string): NoteRow {
  const named = merchant.trim() !== '';
  return { ...row, merchant, ticked: named && (row.ticked || row.merchant.trim() === '') };
}
