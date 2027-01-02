import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  buildPickListRows,
  type PickListLine,
  type PickListStock,
} from './sales-order-document.content.js';

const d = (value: number) => new Prisma.Decimal(value);

const line = (overrides: Partial<PickListLine> = {}): PickListLine => ({
  catalogItemId: 'item-1',
  sku: 'SKU-1',
  name: 'Bremsbelag',
  toFetch: d(2),
  setAside: [],
  ...overrides,
});

const stock = (
  bins: Record<string, [string, number][]>,
  defaults: Record<string, string> = {},
): PickListStock => ({
  candidates: new Map(
    Object.entries(bins).map(([item, list]) => [
      item,
      list.map(([code, free]) => ({ locationId: code, code, free: d(free) })),
    ]),
  ),
  defaultLocationIds: new Map(Object.entries(defaults)),
});

const compact = (rows: ReturnType<typeof buildPickListRows>) =>
  rows.map((row) => [row.binCode, row.sku, row.quantity]);

describe('buildPickListRows (AUT-3371)', () => {
  it('sorts by bin in walking order, numbers by value, lines without a bin last', () => {
    const rows = buildPickListRows(
      [
        line({ sku: 'NOBIN', catalogItemId: null }),
        line({ sku: 'B', catalogItemId: 'b' }),
        line({ sku: 'A10', catalogItemId: 'a10' }),
        line({ sku: 'A2', catalogItemId: 'a2' }),
      ],
      stock({ b: [['B-01', 5]], a10: [['A-10', 5]], a2: [['A-2', 5]] }),
    );
    expect(compact(rows)).toEqual([
      ['A-2', 'A2', '2'],
      ['A-10', 'A10', '2'],
      ['B-01', 'B', '2'],
      [null, 'NOBIN', '2'],
    ]);
  });

  it('takes the default bin first and splits over further bins', () => {
    const rows = buildPickListRows(
      [line({ toFetch: d(5) })],
      stock(
        {
          'item-1': [
            ['A-01', 9],
            ['C-03', 3],
          ],
        },
        { 'item-1': 'C-03' },
      ),
    );
    expect(compact(rows)).toEqual([
      ['A-01', 'SKU-1', '2'],
      ['C-03', 'SKU-1', '3'],
    ]);
  });

  it('does not offer stock of an earlier line again and lists the shortfall without a bin', () => {
    const rows = buildPickListRows(
      [line({ toFetch: d(2) }), line({ toFetch: d(3) })],
      stock({ 'item-1': [['A-01', 3]] }),
    );
    expect(compact(rows)).toEqual([
      ['A-01', 'SKU-1', '2'],
      ['A-01', 'SKU-1', '1'],
      [null, 'SKU-1', '2'],
    ]);
  });

  it('names the pick location for what is already set aside and fetches only the rest', () => {
    const rows = buildPickListRows(
      [line({ toFetch: d(1), setAside: [{ binCode: 'KOM', quantity: d(1) }] })],
      stock({ 'item-1': [['A-01', 4]] }),
    );
    expect(compact(rows)).toEqual([
      ['A-01', 'SKU-1', '1'],
      ['KOM', 'SKU-1', '1'],
    ]);
  });
});
