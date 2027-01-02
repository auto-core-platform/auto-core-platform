import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { summarizeBySeller } from './vehicle-stock-reports.sellers.js';

const dec = (value: string) => new Prisma.Decimal(value);

describe('summarizeBySeller', () => {
  it('sums count, net and gross margin per seller, unassigned last', () => {
    const totals = summarizeBySeller([
      {
        seller_employee_id: null,
        seller_employee: null,
        cost_basis_snapshot: dec('900.00'),
        net: dec('1000.00'),
      },
      {
        seller_employee_id: 'e-2',
        seller_employee: { name: 'Zora Zeller' },
        cost_basis_snapshot: dec('8000.00'),
        net: dec('10000.00'),
      },
      {
        seller_employee_id: 'e-1',
        seller_employee: { name: 'Anna Alt' },
        cost_basis_snapshot: dec('5000.00'),
        net: dec('6000.00'),
      },
      {
        seller_employee_id: 'e-1',
        seller_employee: { name: 'Anna Alt' },
        cost_basis_snapshot: null,
        net: dec('3000.00'),
      },
    ]);

    expect(totals).toEqual([
      {
        seller_employee_id: 'e-1',
        seller_name: 'Anna Alt',
        count: 2,
        gross_margin_known_count: 1,
        gross_margin_total: '1000.00',
        sale_price_total: '9000.00',
      },
      {
        seller_employee_id: 'e-2',
        seller_name: 'Zora Zeller',
        count: 1,
        gross_margin_known_count: 1,
        gross_margin_total: '2000.00',
        sale_price_total: '10000.00',
      },
      {
        seller_employee_id: null,
        seller_name: null,
        count: 1,
        gross_margin_known_count: 1,
        gross_margin_total: '100.00',
        sale_price_total: '1000.00',
      },
    ]);
  });

  it('returns no rows without sales', () => {
    expect(summarizeBySeller([])).toEqual([]);
  });
});
