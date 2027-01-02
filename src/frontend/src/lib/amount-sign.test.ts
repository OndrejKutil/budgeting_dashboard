import assert from 'node:assert/strict';
import { test } from 'node:test';
import { categoryIsNegative, choosesSign, withSign } from './amount-sign.ts';

test('money out for everything but income', () => {
  assert.equal(categoryIsNegative('expense'), true);
  assert.equal(categoryIsNegative('saving'), true);
  assert.equal(categoryIsNegative('investment'), true);
  assert.equal(categoryIsNegative('income'), false);
  assert.equal(categoryIsNegative('exclude'), null);
  assert.equal(categoryIsNegative(undefined), null);
});

test('signs an amount that has digits', () => {
  assert.equal(withSign('250', true), '-250');
  assert.equal(withSign('-250', false), '250');
  assert.equal(withSign('', true), '');
  assert.equal(withSign('250', null), '250');
});

test('only a typed or deleted minus counts as choosing the sign', () => {
  assert.equal(choosesSign('', '-'), true);
  assert.equal(choosesSign('-250', '250'), true);
  assert.equal(choosesSign('-250', '3'), false); // select all, type a new amount
  assert.equal(choosesSign('-2', '-'), false);
  assert.equal(choosesSign('-', ''), false);
  assert.equal(choosesSign('', '2'), false);
});
