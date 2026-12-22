// Run with `npm test` (Node's own test runner, no extra packages).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { furthestBelowTarget, planPurchase, targetsAddUp } from './rebalance.ts';

const VALUES = [119160, 111510, 41220, 30125, 25630, 20240];
const TARGETS = [30, 40, 15, 5, 5, 5];
const holdings = VALUES.map((value, i) => ({ value, target: TARGETS[i] }));
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);

test('new money goes to the holdings below target, by how much they miss', () => {
  const plan = planPurchase(holdings, 20000);
  assert.deepEqual(plan.buy.map(Math.round), [0, 14371, 5629, 0, 0, 0]);
  assert.deepEqual(plan.after.map((share) => share.toFixed(1)), ['32.4', '34.2', '12.7', '8.2', '7.0', '5.5']);
  assert.equal(plan.distanceBefore.toFixed(1), '11.1');
  assert.equal(plan.distanceAfter.toFixed(1), '8.0');
  assert.equal(Math.round(plan.fullAmount ?? 0), 254615);
});

test('the full amount lands exactly on the targets', () => {
  const { fullAmount } = planPurchase(holdings, 0);
  const plan = planPurchase(holdings, fullAmount ?? 0);
  assert.ok(plan.distanceAfter < 1e-9);
});

test('nothing is ever sold and all the money is used', () => {
  for (const money of [1, 999, 50000, 1e7]) {
    const { buy } = planPurchase(holdings, money);
    assert.ok(buy.every((amount) => amount >= 0));
    assert.ok(Math.abs(total(buy) - money) < 1e-6);
  }
});

test('no new money buys nothing', () => {
  assert.deepEqual(planPurchase(holdings, 0).buy, [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(planPurchase(holdings, -500).buy, [0, 0, 0, 0, 0, 0]);
});

test('a target of 0 cannot be reached by buying', () => {
  const plan = planPurchase([{ value: 100, target: 0 }, { value: 100, target: 100 }], 50);
  assert.equal(plan.fullAmount, null);
  assert.deepEqual(plan.buy, [0, 50]);
});

test('a portfolio worth nothing is split by the targets', () => {
  const plan = planPurchase([{ value: 0, target: 25 }, { value: 0, target: 75 }], 1000);
  assert.deepEqual(plan.buy, [250, 750]);
  assert.equal(plan.fullAmount, 0);
});

test('targets must add up to 100', () => {
  assert.equal(targetsAddUp(TARGETS), true);
  assert.equal(targetsAddUp([33.33, 33.33, 33.34]), true);
  assert.equal(targetsAddUp([60, 30]), false);
  assert.equal(targetsAddUp([120, -20]), false);
  assert.equal(targetsAddUp([]), false);
});

test('furthest below target first, none without usable targets', () => {
  assert.deepEqual(furthestBelowTarget(holdings), [1, 2]);
  assert.deepEqual(furthestBelowTarget([{ value: 50, target: 50 }, { value: 50, target: 50 }]), []);
  assert.deepEqual(furthestBelowTarget([{ value: 50, target: 50 }, { value: 50, target: 20 }]), []);
});
