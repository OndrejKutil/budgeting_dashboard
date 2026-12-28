/** What is on screen between two states: `progress` runs from 0 (`from`) to 1 (`to`). */
export type Mix<T> = (from: T, to: T, progress: number) => T;

export const mixNumber: Mix<number> = (from, to, progress) => from + (to - from) * progress;

/** Mixes the numbers that both records have; everything else is taken from `to`. */
export function mixRecord<T extends object>(from: T, to: T, progress: number): T {
  const mixed = { ...to } as Record<string, unknown>;
  for (const [key, value] of Object.entries(to)) {
    const before = (from as Record<string, unknown>)[key];
    if (typeof value === 'number' && typeof before === 'number') mixed[key] = mixNumber(before, value, progress);
  }
  return mixed as T;
}

/**
 * Mixes two running totals of different length, such as a finished month and one in progress. The
 * shorter one goes on at its last value, so the result is always as long as the longer one.
 */
export function mixSeries(from: number[], to: number[], progress: number): number[] {
  const at = (series: number[], index: number) => series[Math.min(index, series.length - 1)] ?? 0;
  return Array.from({ length: Math.max(from.length, to.length) }, (_, index) =>
    mixNumber(at(from, index), at(to, index), progress),
  );
}

export const easeOut = (progress: number) => 1 - (1 - progress) ** 4;
