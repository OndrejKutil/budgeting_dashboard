import type { DashboardTranslationKey } from '@/lib/i18n';
import type { SharedPerson } from '@/lib/api/types';
import { formatMoneyParts } from '@/lib/currency';

export const SHARED_OVERVIEW_KEY = ['shared-costs', 'overview'] as const;
export const PAYMENT_DETAILS_KEY = ['shared-costs', 'payment-details'] as const;
export const personKey = (personId: string) => ['shared-costs', 'person', personId] as const;

const hasCents = (amount: number) => Math.round(amount * 100) % 100 !== 0;

/** "700 Kč", with decimals only when the amount has some. */
export function debtText(amount: number, currency: string): string {
  return debtParts(amount, currency).map((part) => part.value).join('');
}

export function debtParts(amount: number, currency: string): Intl.NumberFormatPart[] {
  return formatMoneyParts(amount, currency, hasCents(amount) ? 2 : 0);
}

/** First letters of the first two words of a name. */
export function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();
}

export function countKey(locale: string, count: number, base: 'people' | 'expenses'): DashboardTranslationKey {
  const category = new Intl.PluralRules(locale).select(count);
  return `pages.sharedCosts.${base}${category === 'one' ? 'One' : category === 'few' ? 'Few' : 'Many'}`;
}

/** Noon, so a plain date stays the same day in every time zone. */
export const plainDate = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00`);

/** "Oct 9", with the year only when it isn't this one. */
export function shortDateOptions(date: string): Intl.DateTimeFormatOptions {
  const sameYear = Number(date.slice(0, 4)) === new Date().getFullYear();
  return { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) };
}

/** Same name apart from case and spacing. */
export const sameName = (a: string, b: string) =>
  a.trim().replace(/\s+/g, ' ').toLocaleLowerCase() === b.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/** Known people whose name fits what was typed so far. */
export function matchingPeople(people: SharedPerson[], typed: string): SharedPerson[] {
  const query = typed.trim().toLocaleLowerCase();
  return people.filter((p) => p.person_name.toLocaleLowerCase().includes(query)).slice(0, 5);
}

export const formatIban = (iban: string) => iban.replace(/(.{4})(?=.)/g, '$1 ');
