import assert from 'node:assert/strict';
import test from 'node:test';

import { dayKey, inRange, monthDays, shift, toUnit, yearMonths, yearPage } from './calendar.ts';

test('weeks start on Monday', () => {
  assert.equal(monthDays('2026-10').blanks, 3); // Thursday
  assert.equal(monthDays('2026-06').blanks, 0); // Monday
  assert.equal(monthDays('2026-11').blanks, 6); // Sunday
});

test('months have the right days, leap years included', () => {
  assert.equal(monthDays('2026-02').days.length, 28);
  assert.equal(monthDays('2028-02').days.length, 29);
  assert.equal(monthDays('2026-12').days.at(-1), '2026-12-31');
  assert.equal(yearMonths('2026').at(-1), '2026-12');
});

test('steps cross months and years', () => {
  assert.equal(shift('2026-12-31', 'day', 1), '2027-01-01');
  assert.equal(shift('2026-03-01', 'day', -1), '2026-02-28');
  assert.equal(shift('2026-01', 'month', -1), '2025-12');
  assert.equal(shift('2026', 'year', 12), '2038');
  assert.equal(dayKey(2026, 12, 1), '2027-01-01');
});

test('a month or year is in range when part of it is', () => {
  assert.equal(inRange('2026-10-16', undefined, '2026-10-15'), false);
  assert.equal(inRange('2026-10', undefined, '2026-10-15'), true);
  assert.equal(inRange('2023', '2024-01-01'), false);
  assert.equal(inRange('2026-10-16'), true);
});

test('keys convert between units', () => {
  assert.equal(toUnit('2026-10-15', 'month'), '2026-10');
  assert.equal(toUnit('2026', 'day'), '2026-01-01');
  assert.deepEqual([yearPage('2026')[0], yearPage('2026').at(-1)], ['2016', '2027']);
});
