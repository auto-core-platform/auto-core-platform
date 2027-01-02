import { describe, expect, it, vi } from 'vitest';
import {
  gtinVariants,
  lookupPickScanCode,
} from './workshop-pick-scan-lookup.js';
import type { PrismaService } from '../prisma/prisma.service.js';

function db(order: unknown, item: unknown) {
  const orderFind = vi.fn<(args: unknown) => Promise<unknown>>();
  orderFind.mockResolvedValue(order);
  const itemFind = vi.fn<(args: unknown) => Promise<unknown>>();
  itemFind.mockResolvedValue(item);
  const prisma = {
    workshopOrder: { findFirst: orderFind },
    catalogItem: { findFirst: itemFind },
  } as unknown as PrismaService;
  return { prisma, orderFind, itemFind };
}

describe('gtinVariants (AUT-4097)', () => {
  it('matches a 14-digit carton code to the 13-digit EAN', () => {
    expect(gtinVariants('04006381333931')).toContain('4006381333931');
    expect(gtinVariants('4006381333931')).toContain('04006381333931');
  });

  it('leaves part numbers and short numbers alone', () => {
    expect(gtinVariants('OF-1007-MAH')).toEqual([]);
    expect(gtinVariants('1234')).toEqual([]);
  });
});

describe('lookupPickScanCode (AUT-4097)', () => {
  it('names the article with its brand, scoped to tenant and site', async () => {
    const fake = db(
      { id: 'o1' },
      { name: 'Oil Filter', brand: { name: 'Mahle' } },
    );

    await expect(
      lookupPickScanCode(fake.prisma, 't1', 's1', 'o1', ' OF-1007-MAH '),
    ).resolves.toEqual({ part: { name: 'Oil Filter', brand: 'Mahle' } });
    expect(fake.orderFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', tenant_id: 't1', site_id: 's1' },
      }),
    );
    expect(fake.itemFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't1' }),
      }),
    );
  });

  it('answers null for a code no article carries', async () => {
    const fake = db({ id: 'o1' }, null);
    await expect(
      lookupPickScanCode(fake.prisma, 't1', 's1', 'o1', 'W-1234'),
    ).resolves.toEqual({ part: null });
  });

  it('rejects an order of another site', async () => {
    const fake = db(null, null);
    await expect(
      lookupPickScanCode(fake.prisma, 't1', 's2', 'o1', 'W-1234'),
    ).rejects.toThrow('not found');
    expect(fake.itemFind).not.toHaveBeenCalled();
  });
});
