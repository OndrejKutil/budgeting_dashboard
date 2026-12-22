import { formatMoneyParts, formatMoneyWhole } from '@/lib/currency';

/** The rules are Czech, so the tax tab counts in crowns whatever the portfolio is shown in. */
export const TAX_CURRENCY = 'CZK';

export const money = (value: number) => formatMoneyWhole(Math.abs(value) < 0.5 ? 0 : value, TAX_CURRENCY);

/** The amount without the currency, for figures that show it separately. */
export const bareAmount = (value: number) =>
  formatMoneyParts(value, TAX_CURRENCY, 0)
    .filter((part) => part.type !== 'currency' && part.type !== 'literal')
    .map((part) => part.value)
    .join('');
