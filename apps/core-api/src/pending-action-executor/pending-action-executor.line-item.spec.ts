import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { fixedPriceColumns } from './pending-action-executor.line-item.js';

describe('proposed fixed-price line (AUT-4352)', () => {
  const prisma = (awMinutes: number | null) =>
    ({
      laborOperation: {
        findFirst: jest.fn(async () => ({
          fixed_price_net: new Prisma.Decimal(49),
          standard_aw: new Prisma.Decimal(5),
        })),
      },
      catalogProviderSettings: {
        findFirst: jest.fn(async () =>
          awMinutes === null ? null : { aw_minutes: awMinutes },
        ),
      },
    }) as never;

  it.each([
    [null, 0.5],
    [12, 1],
  ])(
    'stores the 5 AW of the operation as hours (%s minutes per AW)',
    async (awMinutes, hours) => {
      const columns = await fixedPriceColumns(
        prisma(awMinutes),
        'tenant-1',
        null,
        'op-1',
        49,
      );

      expect(columns).toMatchObject({ is_fixed_price: true });
      expect(Number((columns as { standard_aw: unknown }).standard_aw)).toBe(
        hours,
      );
    },
  );

  it('leaves a line with another price billed by time', async () => {
    await expect(
      fixedPriceColumns(prisma(null), 'tenant-1', null, 'op-1', 60),
    ).resolves.toEqual({});
  });
});
