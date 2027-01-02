/**
 * The category decides the sign of a new amount: money out unless it is income. The text field stays
 * the truth, so these only ever add or remove a leading minus, and never after the user chose a sign.
 */

/** true = money out, false = money in, null = this category type says nothing about the sign. */
export function categoryIsNegative(type: string | undefined): boolean | null {
  if (type === 'expense' || type === 'saving' || type === 'investment') return true;
  if (type === 'income') return false;
  return null;
}

const isNegative = (value: string) => value.trim().startsWith('-');
const hasDigits = (value: string) => /\d/.test(value);

export function withSign(value: string, negative: boolean | null): string {
  if (negative === null || !hasDigits(value)) return value;
  const bare = value.trim().replace(/^-/, '');
  return negative ? `-${bare}` : bare;
}

/** Whether this keystroke was the user choosing the sign: they typed a minus, or deleted just the minus. */
export function choosesSign(previous: string, next: string): boolean {
  if (isNegative(next) && !isNegative(previous)) return true;
  return isNegative(previous) && hasDigits(previous) && next === previous.trim().slice(1);
}
