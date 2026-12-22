/**
 * Texts of the app in every language. One file per page, with both languages next to each other;
 * `app.ts` holds what is shared (menus, common buttons, category types, the profile).
 */
import { app } from './app';
import { accounts } from './accounts';
import { budgetMaker } from './budgetMaker';
import { cashFlow } from './cashFlow';
import { categories } from './categories';
import { dividendCalculator } from './dividendCalculator';
import { emergencyFund } from './emergencyFund';
import { funds } from './funds';
import { imports } from './imports';
import { investments } from './investments';
import { investmentScenarios } from './investmentScenarios';
import { investmentTax } from './investmentTax';
import { merchants } from './merchants';
import { monthlyAnalytics } from './monthlyAnalytics';
import { netWorth } from './netWorth';
import { overview } from './overview';
import { recurring } from './recurring';
import { screenshotImport } from './screenshotImport';
import { sharedCosts } from './sharedCosts';
import { statementImport } from './statementImport';
import { transactions } from './transactions';
import { yearlyAnalytics } from './yearlyAnalytics';

export const LOCALES = ['en-US', 'cs-CZ'] as const;

export type AppLocale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: AppLocale = 'en-US';

export const LOCALE_LABELS: Record<AppLocale, string> = {
  'en-US': 'English',
  'cs-CZ': 'Čeština',
};

export const isAppLocale = (value: unknown): value is AppLocale =>
  typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
const dashboardTranslations = {
  'en-US': {
    ...app.en,
    pages: {
      funds: funds.en,
      transactions: transactions.en,
      merchants: merchants.en,
      screenshotImport: screenshotImport.en,
      sharedCosts: sharedCosts.en,
      imports: imports.en,
      statementImport: statementImport.en,
      budgetMaker: budgetMaker.en,
      overview: overview.en,
      monthlyAnalytics: monthlyAnalytics.en,
      yearlyAnalytics: yearlyAnalytics.en,
      cashFlow: cashFlow.en,
      investments: investments.en,
      investmentScenarios: investmentScenarios.en,
      investmentTax: investmentTax.en,
      dividendCalculator: dividendCalculator.en,
      emergencyFund: emergencyFund.en,
      accounts: accounts.en,
      categories: categories.en,
      recurring: recurring.en,
      netWorth: netWorth.en,
    },
  },
  'cs-CZ': {
    ...app.cs,
    pages: {
      funds: funds.cs,
      transactions: transactions.cs,
      merchants: merchants.cs,
      screenshotImport: screenshotImport.cs,
      sharedCosts: sharedCosts.cs,
      imports: imports.cs,
      statementImport: statementImport.cs,
      budgetMaker: budgetMaker.cs,
      overview: overview.cs,
      monthlyAnalytics: monthlyAnalytics.cs,
      yearlyAnalytics: yearlyAnalytics.cs,
      cashFlow: cashFlow.cs,
      investments: investments.cs,
      investmentScenarios: investmentScenarios.cs,
      investmentTax: investmentTax.cs,
      dividendCalculator: dividendCalculator.cs,
      emergencyFund: emergencyFund.cs,
      accounts: accounts.cs,
      categories: categories.cs,
      recurring: recurring.cs,
      netWorth: netWorth.cs,
    },
  },
} as const;

export type TranslationKey = keyof typeof dashboardTranslations['en-US'];

type DotPrefix<TPrefix extends string, TKey extends string> = `${TPrefix}.${TKey}`;

type DotNestedKeys<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends Record<string, unknown>
      ? DotPrefix<K, DotNestedKeys<T[K]>>
      : never;
}[keyof T & string];

export type DashboardTranslationKey = DotNestedKeys<typeof dashboardTranslations['en-US']>;

export function translate(locale: AppLocale, key: DashboardTranslationKey, params?: Record<string, string | number>): string {
  const segments = key.split('.');
  let value: unknown = dashboardTranslations[locale];

  for (const segment of segments) {
    value = typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)[segment]
      : undefined;
  }

  const fallback = segments.reduce<unknown>(
    (current, segment) => typeof current === 'object' && current !== null
      ? (current as Record<string, unknown>)[segment]
      : undefined,
    dashboardTranslations[DEFAULT_LOCALE],
  );

  const template = typeof value === 'string'
    ? value
    : typeof fallback === 'string'
      ? fallback
      : key;

  if (!params) return template;

  return Object.entries(params).reduce(
    (result, [name, paramValue]) => result.replaceAll(`{${name}}`, String(paramValue)),
    template,
  );
}
