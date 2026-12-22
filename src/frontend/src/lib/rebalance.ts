/** One holding for planning: what it is worth and its target share in percent. */
export interface TargetedHolding {
  value: number;
  target: number;
}

export interface PurchasePlan {
  /** Money to put into each holding; together the new money. */
  buy: number[];
  /** Share of each holding afterwards, 0-100. */
  after: number[];
  /** How far the shares are from the targets: the part of the portfolio in the wrong place, 0-100. */
  distanceBefore: number;
  distanceAfter: number;
  /** New money that would reach every target without selling; null when a holding should be at 0. */
  fullAmount: number | null;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const shares = (values: number[]) => {
  const total = sum(values);
  return values.map((value) => (total > 0 ? (value / total) * 100 : 0));
};
const distance = (values: number[], targets: number[]) =>
  sum(shares(values).map((share, i) => Math.abs(share - targets[i]))) / 2;

/**
 * Splits new money between holdings in proportion to how much each is missing to its target in the
 * portfolio with that money in it. Nothing is ever sold, so a holding above its target gets nothing.
 */
export function planPurchase(holdings: TargetedHolding[], newMoney: number): PurchasePlan {
  const values = holdings.map((holding) => holding.value);
  const targets = holdings.map((holding) => holding.target);
  const money = Math.max(0, newMoney);
  const current = sum(values);

  const missing = holdings.map(({ value, target }) => Math.max(0, (target / 100) * (current + money) - value));
  const missingTotal = sum(missing);
  const buy = missing.map((amount) => (missingTotal > 0 ? (amount / missingTotal) * money : 0));
  const after = values.map((value, i) => value + buy[i]);

  // The holding furthest above its target decides how large the portfolio has to grow.
  const sizes = holdings.map(({ value, target }) => (value <= 0 ? 0 : target > 0 ? value / (target / 100) : Infinity));
  const size = Math.max(current, ...sizes);

  return {
    buy,
    after: shares(after),
    distanceBefore: distance(values, targets),
    distanceAfter: distance(after, targets),
    fullAmount: Number.isFinite(size) ? size - current : null,
  };
}

/** Whether targets can be used: every one a number from 0, together 100. */
export function targetsAddUp(targets: number[]): boolean {
  return targets.every((target) => target >= 0) && Math.abs(sum(targets) - 100) <= 0.01;
}

/** A holding this many percentage points under its target counts as below it. */
const BELOW_TARGET_POINTS = 0.1;

/** Positions of the holdings below their target, the furthest first. Empty without usable targets. */
export function furthestBelowTarget(holdings: TargetedHolding[]): number[] {
  if (!targetsAddUp(holdings.map((holding) => holding.target))) return [];
  const missing = shares(holdings.map((holding) => holding.value)).map((share, i) => holdings[i].target - share);
  return missing
    .map((_, i) => i)
    .filter((i) => missing[i] >= BELOW_TARGET_POINTS)
    .sort((a, b) => missing[b] - missing[a]);
}
