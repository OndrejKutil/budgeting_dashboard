import { parseAmount } from '@/components/budget/budget-rows';
import type { HoldingDetail, HoldingUpdateRequest, IndexKey } from '@/lib/api/types';
import { toLocalDateString } from '@/lib/dates';
import { joinName, splitName } from './helpers';

export interface PurchaseForm {
  /** Only for the form: React key and field ids. */
  id: string;
  quantity: string;
  price: string;
  /** YYYY-MM-DD */
  boughtOn: string;
}

export interface HoldingForm {
  /** Name, ticker or both, as typed. */
  name: string;
  currentPrice: string;
  /** Null until chosen; the guess from the name is shown then. */
  movesLike: IndexKey | null;
  purchases: PurchaseForm[];
}

let purchaseCount = 0;
const purchaseId = () => `purchase-${purchaseCount++}`;

export function startForm(holding?: HoldingDetail): HoldingForm {
  if (!holding) {
    return {
      name: '',
      currentPrice: '',
      movesLike: null,
      purchases: [{ id: purchaseId(), quantity: '', price: '', boughtOn: toLocalDateString(new Date()) }],
    };
  }
  return {
    name: joinName(holding.name, holding.ticker),
    currentPrice: String(holding.current_price),
    movesLike: holding.moves_like,
    purchases: holding.purchases.map((purchase) => ({
      id: purchaseId(),
      quantity: String(purchase.quantity),
      price: String(purchase.price),
      boughtOn: purchase.bought_on,
    })),
  };
}

/** A typed number from 0 up; NaN for an empty field or anything else. */
export function parsePositive(text: string): number {
  const value = text.trim() === '' ? NaN : parseAmount(text);
  return value >= 0 ? value : NaN;
}

export function toRequest(form: HoldingForm): HoldingUpdateRequest {
  return {
    ...splitName(form.name),
    current_price: parsePositive(form.currentPrice),
    moves_like: form.movesLike,
    purchases: form.purchases.map((purchase) => ({
      quantity: parsePositive(purchase.quantity),
      price: parsePositive(purchase.price),
      bought_on: purchase.boughtOn,
    })),
  };
}

/** What the holding is worth and what was paid for it; null while a number is missing. */
export function worth(form: HoldingForm): { value: number; paid: number } | null {
  const { current_price: price, purchases } = toRequest(form);
  const value = purchases.reduce((total, purchase) => total + purchase.quantity * price, 0);
  const paid = purchases.reduce((total, purchase) => total + purchase.quantity * purchase.price, 0);
  return Number.isNaN(value) || Number.isNaN(paid) ? null : { value, paid };
}
