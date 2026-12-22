import type { DashboardTranslationKey } from './index';

/** Texts that come in "...One / ...Few / ...Many", without the ending. */
type CountedText<K = DashboardTranslationKey> = K extends `${infer Base}Many` ? Base : never;

/** Czech has three forms (1, 2 to 4, 5 and more), English only uses One and Many. */
export function pluralForm(locale: string, count: number): 'One' | 'Few' | 'Many' {
  const category = new Intl.PluralRules(locale).select(count);
  return category === 'one' ? 'One' : category === 'few' ? 'Few' : 'Many';
}

/** Which form of the text fits this count in this language. */
export const pluralKey = (locale: string, count: number, text: CountedText): DashboardTranslationKey =>
  `${text}${pluralForm(locale, count)}` as DashboardTranslationKey;
