import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  loadWriteOffLimitFormatter,
  writeOffLimits,
} from './write-off-limits.js';

const settings = {
  write_off_small_amount_limit: new Prisma.Decimal('5'),
  write_off_skonto_percent_limit: new Prisma.Decimal('3'),
};

const db = (row: typeof settings | null) =>
  ({
    financeSettings: {
      findFirst: vi.fn(() => Promise.resolve(row)),
    },
  }) as unknown as Parameters<typeof loadWriteOffLimitFormatter>[0];

describe('write-off limits (AUT-2915)', () => {
  it('takes the small amount as is and the Skonto as a share of the invoice', () => {
    const limits = writeOffLimits(settings, new Prisma.Decimal('2565.12'));
    expect(limits.SMALL_AMOUNT.toFixed(2)).toBe('5.00');
    expect(limits.SKONTO.toFixed(2)).toBe('76.95');
  });

  it('offers nothing while the tenant has no finance settings', async () => {
    const format = await loadWriteOffLimitFormatter(db(null), 'tenant');
    expect(format(new Prisma.Decimal('100'))).toBeUndefined();
  });

  it('formats both limits for API responses', async () => {
    const format = await loadWriteOffLimitFormatter(db(settings), 'tenant');
    expect(format(new Prisma.Decimal('100'))).toEqual({
      smallAmount: '5.00',
      skontoAmount: '3.00',
    });
  });
});
