import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  compareKeyset,
  itemSortValue,
  keysetPage,
  resolveReceivablesSort,
  sortKind,
} from './receivables-keyset.js';
import type { OpenBalance } from './receivables-items.js';

const item = (over: Partial<OpenBalance>) =>
  ({
    id: 'a',
    customerId: 'c1',
    invoiceNumber: 'RE-1',
    dueDay: '2026-12-01',
    outstanding: new Prisma.Decimal('700'),
    ...over,
  }) as OpenBalance;

describe('receivables sort (AUT-4212)', () => {
  it('sorts invoice number and customer as text, ascending by default', () => {
    for (const field of ['invoiceNumber', 'customer'] as const) {
      expect(resolveReceivablesSort(field, undefined)).toEqual({
        field,
        direction: 'asc',
      });
      expect(sortKind(field)).toBe('text');
    }
    expect(() => resolveReceivablesSort('customerName', 'asc')).toThrow();
  });

  it('takes the number of the invoice or the name of its customer', () => {
    const customers = new Map([['c1', { name: 'Österle', type: 'PRIVATE' }]]);
    const of = (field: 'invoiceNumber' | 'customer', over = {}) =>
      itemSortValue({ field, direction: 'asc' }, item(over), customers);
    expect(of('invoiceNumber')).toBe('RE-1');
    expect(of('invoiceNumber', { invoiceNumber: null })).toBe('');
    expect(of('customer')).toBe('Österle');
  });

  it('orders digit runs by value and umlauts beside their base letter, ties by id', () => {
    const at = (value: string, id = 'a') => ({ value, id });
    expect(compareKeyset('text', at('RE-9'), at('RE-10'))).toBeLessThan(0);
    expect(compareKeyset('text', at('Österle'), at('Zeller'))).toBeLessThan(0);
    expect(compareKeyset('text', at('Huber', 'a'), at('Huber', 'b'))).toBe(-1);
  });

  it('continues after the cursor position without repeating a row', () => {
    const rows = ['Zeller', 'Huber', 'Österle'].map((value, index) => ({
      value,
      id: String(index),
    }));
    const page = keysetPage(
      rows,
      (row) => row,
      'text',
      'asc',
      { value: 'Huber', id: '1' },
      5,
    );
    expect(page.map((row) => row.value)).toEqual(['Österle', 'Zeller']);
  });
});
