import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  AGE_REPORT_SORT_FIELDS,
  pageIdsByValue,
  parseReportSort,
  reorderByIds,
  sortPattern,
} from './vehicle-stock-reports.sort.js';

const d = (value: string | null) =>
  value === null ? null : new Prisma.Decimal(value);

describe('vehicle stock report sort helpers', () => {
  it('parses field and direction and ignores unknown fields', () => {
    expect(parseReportSort('cost_basis:desc', AGE_REPORT_SORT_FIELDS)).toEqual({
      field: 'cost_basis',
      direction: 'desc',
    });
    expect(
      parseReportSort('plate:asc', AGE_REPORT_SORT_FIELDS),
    ).toBeUndefined();
    expect(parseReportSort(undefined, AGE_REPORT_SORT_FIELDS)).toBeUndefined();
  });

  it('builds a pattern that only accepts known fields and directions', () => {
    const pattern = sortPattern(AGE_REPORT_SORT_FIELDS);
    expect(pattern.test('asking_price:asc')).toBe(true);
    expect(pattern.test('asking_price:up')).toBe(false);
    expect(pattern.test('invoice_date:asc')).toBe(false);
  });

  it('orders pages by value with unknown values last in both directions', () => {
    const items = [
      { id: 'a', value: d('10') },
      { id: 'b', value: null },
      { id: 'c', value: d('30') },
      { id: 'd', value: d('20') },
    ];
    expect(pageIdsByValue(items, 'desc', 0, 10)).toEqual(['c', 'd', 'a', 'b']);
    expect(pageIdsByValue(items, 'asc', 0, 10)).toEqual(['a', 'd', 'c', 'b']);
    expect(pageIdsByValue(items, 'desc', 1, 2)).toEqual(['d', 'a']);
  });

  it('breaks ties by id so pages do not overlap', () => {
    const items = [
      { id: 'b', value: d('5') },
      { id: 'a', value: d('5') },
    ];
    expect(pageIdsByValue(items, 'desc', 0, 2)).toEqual(['a', 'b']);
  });

  it('re-orders rows to the page id order', () => {
    expect(reorderByIds([{ id: 'x' }, { id: 'y' }], ['y', 'x'])).toEqual([
      { id: 'y' },
      { id: 'x' },
    ]);
  });
});
