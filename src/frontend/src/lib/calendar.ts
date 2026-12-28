/**
 * Dates of the date and month pickers as plain strings: a day is YYYY-MM-DD, a month YYYY-MM and
 * a year YYYY. They compare and sort as text, and no time zone can move them.
 */
export type CalendarUnit = 'day' | 'month' | 'year';

const KEY_LENGTH: Record<CalendarUnit, number> = { day: 10, month: 7, year: 4 };
/** Years shown at once. */
export const YEARS_PER_PAGE = 12;

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

/** The day, month or year that `key` falls in; a shorter key gets its first month or day. */
export const toUnit = (key: string, unit: CalendarUnit) => (key + '-01-01').slice(0, KEY_LENGTH[unit]);

/** `month` is 0-based and may run over: 12 is January of the next year. */
export function dayKey(year: number, month: number, day: number): string {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** The key `steps` days, months or years away. */
export function shift(key: string, unit: CalendarUnit, steps: number): string {
  const [year, month, day] = toUnit(key, 'day').split('-').map(Number);
  if (unit === 'day') return dayKey(year, month - 1, day + steps);
  if (unit === 'month') return toUnit(dayKey(year, month - 1 + steps, 1), 'month');
  return pad(year + steps, 4);
}

/** Whether any part of `key` lies between `min` and `max` (days, both included). */
export function inRange(key: string, min?: string, max?: string): boolean {
  return (!min || key >= min.slice(0, key.length)) && (!max || key <= max.slice(0, key.length));
}

/** The days of a month and how many empty cells come before the 1st in a week that starts on Monday. */
export function monthDays(month: string): { blanks: number; days: string[] } {
  const [year, number] = month.split('-').map(Number);
  const first = new Date(0);
  first.setUTCFullYear(year, number - 1, 1);
  const count = Number(dayKey(year, number, 0).slice(8));
  return {
    blanks: (first.getUTCDay() + 6) % 7,
    days: Array.from({ length: count }, (_, index) => `${month}-${pad(index + 1)}`),
  };
}

export const yearMonths = (year: string) => Array.from({ length: 12 }, (_, index) => `${year}-${pad(index + 1)}`);

/** The page of years that `year` is on. */
export function yearPage(year: string): string[] {
  const start = Number(year) - (Number(year) % YEARS_PER_PAGE);
  return Array.from({ length: YEARS_PER_PAGE }, (_, index) => pad(start + index, 4));
}
