import assert from 'node:assert/strict';
import { test } from 'node:test';
import { treemap } from './treemap.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test('every tile has its share of the area and stays inside', () => {
  const values = [16.6, 56, 9.6, 17.8];
  const tiles = treemap(values, 354, 230);
  tiles.forEach((tile, i) => {
    near(tile.width * tile.height, (values[i] / 100) * 354 * 230);
    assert.ok(tile.x >= 0 && tile.y >= 0 && tile.x + tile.width <= 354 + 1e-6 && tile.y + tile.height <= 230 + 1e-6);
  });
});

test('tiles do not overlap', () => {
  const tiles = treemap([62, 14, 11, 10, 3], 1200, 240);
  for (const a of tiles) {
    for (const b of tiles) {
      if (a === b) continue;
      const wide = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const high = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      assert.ok(wide < 1e-6 || high < 1e-6);
    }
  }
});

test('one value fills everything, and nothing breaks without a size', () => {
  assert.deepEqual(treemap([5], 300, 100), [{ x: 0, y: 0, width: 300, height: 100 }]);
  assert.equal(treemap([5, 3], 0, 100).length, 2);
});
