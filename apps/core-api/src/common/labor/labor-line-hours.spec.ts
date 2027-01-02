import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { laborLineHours } from './labor-line-hours.js';

describe('laborLineHours (AUT-4352)', () => {
  it('reads the quantity of a time-priced line as hours', () => {
    expect(
      laborLineHours({ quantity: '1.5', standard_aw: '9' }).toString(),
    ).toBe('1.5');
  });

  it('keeps the planned time of a fixed-price line, per unit', () => {
    expect(
      laborLineHours({
        quantity: new Prisma.Decimal(2),
        is_fixed_price: true,
        standard_aw: new Prisma.Decimal('0.4'),
      }).toString(),
    ).toBe('0.8');
  });

  it('counts no hours for a fixed price without a time', () => {
    expect(
      laborLineHours({
        quantity: 1,
        is_fixed_price: true,
        standard_aw: null,
      }).toString(),
    ).toBe('0');
  });
});
