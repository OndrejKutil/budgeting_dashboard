export interface Tile {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Fills a rectangle with one tile per value, its area in proportion to the value. Squarified
 * layout (Bruls, Huizing and van Wijk): largest first, in rows chosen to keep tiles close to
 * squares. Tiles come back in the order of the values; the values have to be above zero.
 */
export function treemap(values: number[], width: number, height: number): Tile[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  const tiles: Tile[] = new Array(values.length);
  if (!(total > 0) || width <= 0 || height <= 0) return tiles.fill({ x: 0, y: 0, width: 0, height: 0 });

  const queue = values
    .map((value, index) => ({ index, area: (value / total) * width * height }))
    .sort((a, b) => b.area - a.area);
  const sum = (row: typeof queue) => row.reduce((area, item) => area + item.area, 0);
  /** Longer side over shorter side of the least square tile when the row lies along `side`. */
  const worst = (row: typeof queue, side: number) => {
    const depth = sum(row) / side;
    return Math.max(...row.map((item) => Math.max(depth ** 2 / item.area, item.area / depth ** 2)));
  };

  let left = { x: 0, y: 0, width, height };
  while (queue.length > 0) {
    const side = Math.min(left.width, left.height);
    const row = [queue.shift()!];
    while (queue.length > 0 && worst([...row, queue[0]], side) <= worst(row, side)) row.push(queue.shift()!);

    const depth = sum(row) / side;
    const upright = left.width >= left.height;
    let offset = 0;
    for (const { index, area } of row) {
      const length = area / depth;
      tiles[index] = upright
        ? { x: left.x, y: left.y + offset, width: depth, height: length }
        : { x: left.x + offset, y: left.y, width: length, height: depth };
      offset += length;
    }
    left = upright
      ? { ...left, x: left.x + depth, width: left.width - depth }
      : { ...left, y: left.y + depth, height: left.height - depth };
  }
  return tiles;
}
