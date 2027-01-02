import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { billCostTypes } from './vendor-credit-cost-type.js';

const D = (value: string) => new Prisma.Decimal(value);
type Line = Parameters<typeof billCostTypes>[0][number];

const line = (total: string, overrides: Partial<Line> = {}): Line => ({
  tax_rate: D('20'),
  tax_code: 'DOMESTIC',
  export_tax_rate: null,
  line_total: D(total),
  cost_type: null,
  is_rounding: false,
  purchase_order_item_id: null,
  vehicle_purchase_id: null,
  price_choice: null,
  ...overrides,
});
const AT_20 = { tax_code: 'DOMESTIC' as const, tax_rate: 20 };

describe('billCostTypes (AUT-4885)', () => {
  it('names the cost type with the largest sum first and ignores the rounding line', () => {
    const lines = [
      line('50', { cost_type: 'FREIGHT' }),
      line('30', { purchase_order_item_id: 'poi-1' }),
      line('40', { cost_type: 'PARTS' }),
      line('900', { is_rounding: true }),
      line('800', { cost_type: 'RENT', tax_rate: D('10') }),
    ];
    expect(billCostTypes(lines, AT_20)).toEqual(['PARTS', 'FREIGHT']);
  });

  it('proposes no cost type while the price of a car on the bill is complained', () => {
    const car = { vehicle_purchase_id: 'vp-1' };
    const parts = line('500', { cost_type: 'PARTS' });
    expect(billCostTypes([line('100', car), parts], AT_20)).toEqual([
      'PARTS',
      null,
    ]);
    expect(
      billCostTypes(
        [line('100', { ...car, price_choice: 'COMPLAINT' }), parts],
        AT_20,
      ),
    ).toEqual([null, 'PARTS']);
  });

  it('separates the reference rates of reverse charge lines; a missing one is 19 %', () => {
    const tax = { tax_code: 'REVERSE_CHARGE' as const, tax_rate: D('0') };
    const lines = [
      line('10', { ...tax, cost_type: 'RENT' }),
      line('90', { ...tax, export_tax_rate: D('7'), cost_type: 'ENERGY' }),
    ];
    expect(billCostTypes(lines, { ...tax, export_tax_rate: 19 })).toEqual([
      'RENT',
    ]);
    expect(billCostTypes(lines, { ...tax, export_tax_rate: 7 })).toEqual([
      'ENERGY',
    ]);
  });
});
