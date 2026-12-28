import assert from 'node:assert/strict';
import test from 'node:test';

import { easeOut, mixRecord, mixSeries } from './tween.ts';

test('a shorter series goes on at its last value', () => {
  assert.deepEqual(mixSeries([10, 20], [0, 0, 40], 0.5), [5, 10, 30]);
  assert.deepEqual(mixSeries([], [10], 0.5), [5]);
  assert.deepEqual(mixSeries([], [], 0.5), []);
});

test('only numbers that both have are mixed', () => {
  const from = { a: 0, b: null as number | null, name: 'old' };
  assert.deepEqual(mixRecord(from, { a: 10, b: 4, name: 'new' }, 0.5), { a: 5, b: 4, name: 'new' });
});

test('easing starts at 0 and ends at 1', () => {
  assert.deepEqual([easeOut(0), easeOut(1)], [0, 1]);
});
