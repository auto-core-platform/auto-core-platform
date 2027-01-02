import { describe, expect, it } from 'vitest';
import { compareCountLineOrder } from './inventory-count-line-order.js';

const row = (id: string, binCode: string, sku: string) => ({ id, binCode, sku });

describe('compareCountLineOrder', () => {
  it('sorts by bin (natural), then part number, stable over reloads', () => {
    const rows = [
      row('7', 'GEN', 'B-1'),
      row('6', 'A10', 'X'),
      row('5', 'A02', 'B-2'),
      row('4', 'A02', 'A-1'),
      row('3', 'A01', 'Z'),
      row('2', 'A02', 'A-1'),
      row('1', 'GEN', 'A-1'),
    ];
    const sorted = [...rows].sort(compareCountLineOrder);
    expect(sorted.map((r) => `${r.binCode}/${r.sku}/${r.id}`)).toEqual([
      'A01/Z/3',
      'A02/A-1/2',
      'A02/A-1/4',
      'A02/B-2/5',
      'A10/X/6',
      'GEN/A-1/1',
      'GEN/B-1/7',
    ]);
    expect([...rows].reverse().sort(compareCountLineOrder)).toEqual(sorted);
  });

  it('keeps bins that differ only in case in separate runs', () => {
    const sorted = [
      row('1', 'a01', 'B'),
      row('2', 'A01', 'C'),
      row('3', 'a01', 'A'),
      row('4', 'A01', 'D'),
    ].sort(compareCountLineOrder);
    expect(sorted.map((r) => r.binCode)).toEqual(['A01', 'A01', 'a01', 'a01']);
  });
});
