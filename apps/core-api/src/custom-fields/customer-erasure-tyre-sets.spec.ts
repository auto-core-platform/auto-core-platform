import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import {
  CUSTOMER_ERASE_TYRE_SETS_STORED,
  findStoredTyreSets,
  storedTyreSetsException,
} from './customer-erasure-tyre-sets.js';

const set = (n: number) => ({
  id: `set-${n}`,
  number: `TS-00000${n}`,
  site_id: `site-${n}`,
  site: { name: `Site ${n}` },
});

const txWith = (sets: Array<ReturnType<typeof set>>) => {
  const findMany = vi.fn().mockResolvedValue(sets);
  return { findMany, tx: { tyreSet: { findMany } } as never };
};

describe('stored tyre sets of an erasure (AUT-4169)', () => {
  it('reads tenant-wide, stored sets only', async () => {
    const { findMany, tx } = txWith([]);

    await expect(findStoredTyreSets(tx, 'tenant-1', 'cust-1')).resolves.toEqual(
      [],
    );
    expect(findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        customer_id: 'cust-1',
        status: 'IN_STORAGE',
      },
      select: {
        id: true,
        number: true,
        site_id: true,
        site: { select: { name: true } },
      },
      orderBy: { number: 'asc' },
    });
  });

  it('refuses and names every stored set with its page link', async () => {
    const { tx } = txWith([set(1), set(2)]);

    const error = storedTyreSetsException(
      await findStoredTyreSets(tx, 'tenant-1', 'cust-1'),
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: CUSTOMER_ERASE_TYRE_SETS_STORED,
      count: 2,
      numbers: 'TS-000001, TS-000002',
      tyreSets: [
        {
          id: 'set-1',
          number: 'TS-000001',
          href: '/workshop/tyre-storage/set-1',
          siteId: 'site-1',
          siteName: 'Site 1',
        },
        {
          id: 'set-2',
          number: 'TS-000002',
          href: '/workshop/tyre-storage/set-2',
          siteId: 'site-2',
          siteName: 'Site 2',
        },
      ],
    });
  });
});
