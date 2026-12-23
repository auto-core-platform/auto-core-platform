import { ConflictException } from '@nestjs/common';
import {
  assertNoStoredTyreSets,
  CUSTOMER_ERASE_TYRE_SETS_STORED,
} from './customer-erasure-tyre-sets.js';

const txWith = (sets: Array<{ id: string; number: string }>) => {
  const findMany = jest.fn().mockResolvedValue(sets);
  return { findMany, tx: { tyreSet: { findMany } } as never };
};

describe('assertNoStoredTyreSets (AUT-4169)', () => {
  it('passes without stored sets and reads tenant-wide, stored sets only', async () => {
    const { findMany, tx } = txWith([]);

    await expect(
      assertNoStoredTyreSets(tx, 'tenant-1', 'cust-1'),
    ).resolves.toBeUndefined();
    expect(findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        customer_id: 'cust-1',
        status: 'IN_STORAGE',
      },
      select: { id: true, number: true },
      orderBy: { number: 'asc' },
    });
  });

  it('refuses and names every stored set with its page link', async () => {
    const { tx } = txWith([
      { id: 'set-1', number: 'TS-000001' },
      { id: 'set-2', number: 'TS-000002' },
    ]);

    const error = await assertNoStoredTyreSets(tx, 'tenant-1', 'cust-1').catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: CUSTOMER_ERASE_TYRE_SETS_STORED,
      count: 2,
      numbers: 'TS-000001, TS-000002',
      tyreSets: [
        {
          id: 'set-1',
          number: 'TS-000001',
          href: '/workshop/tyre-storage/set-1',
        },
        {
          id: 'set-2',
          number: 'TS-000002',
          href: '/workshop/tyre-storage/set-2',
        },
      ],
    });
  });
});
