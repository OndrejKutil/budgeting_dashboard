import type { Recurring } from '@/lib/api/types';
import { daysDiff, toLocalDateString } from '@/lib/dates';

/**
 * Where a template's current occurrence stands.
 * - due:      an exact template on or past its date (the Post button);
 * - waiting:  a flexible template inside its window: matching links the transaction when it shows up;
 * - missed:   a flexible template whose window ended with nothing linked (link one, or skip);
 * - upcoming: not yet; paused: switched off.
 */
export type RecurringStatus = 'paused' | 'due' | 'waiting' | 'missed' | 'upcoming';

/** Same as the backend's EXACT_TOLERANCE_DAYS: an exact date may be booked a few days either side. */
const EXACT_TOLERANCE_DAYS = 3;
const DEFAULT_WINDOW_DAYS = 3;

/** An estimate, or a date that isn't fixed: matched to the real transaction, never posted. */
export const isFlexible = (r: Recurring) =>
  (r.amount_mode ?? 'exact') !== 'exact' || (r.date_mode ?? 'exact') !== 'exact';

export const isApproximate = (r: Recurring) => (r.amount_mode ?? 'exact') === 'approximate';

const parse = (s: string) => new Date(`${s}T12:00:00`);
const shift = (s: string, days: number) => {
  const d = parse(s);
  d.setDate(d.getDate() + days);
  return toLocalDateString(d);
};

/** The days the current occurrence may land on (mirrors helper/recurring_matching.py). */
export function occurrenceWindow(r: Recurring): { start: string; end: string } {
  const mode = r.date_mode ?? 'exact';
  if (mode === 'month') {
    const d = parse(r.next_date);
    return {
      start: toLocalDateString(new Date(d.getFullYear(), d.getMonth(), 1)),
      end: toLocalDateString(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
    };
  }
  const days = mode === 'window' ? (r.date_window_days || DEFAULT_WINDOW_DAYS) : EXACT_TOLERANCE_DAYS;
  return { start: shift(r.next_date, -days), end: shift(r.next_date, days) };
}

export function recurringStatus(r: Recurring): RecurringStatus {
  if (r.is_active === false) return 'paused';
  if (!isFlexible(r)) return daysDiff(r.next_date) <= 0 ? 'due' : 'upcoming';
  const { start, end } = occurrenceWindow(r);
  if (daysDiff(start) > 0) return 'upcoming';
  return daysDiff(end) >= 0 ? 'waiting' : 'missed';
}

/** Needs the user: an exact template to post, or a flexible one that was never found. */
export const needsAction = (r: Recurring) => {
  const s = recurringStatus(r);
  return s === 'due' || s === 'missed';
};
