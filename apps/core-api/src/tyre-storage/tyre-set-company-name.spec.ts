import { describe, expect, it, vi } from 'vitest';
import { loadOwnerChangeNames } from './tyre-set-owner.js';
import { queryTyreSetsForList } from './tyre-set-list.read.js';

describe('business customer names in tyre storage (AUT-4177)', () => {
  it('WHEN the reader lacks customer.read THEN sorting by customer follows no name', async () => {
    const findMany = vi.fn().mockReturnValue([]);
    const prisma = {
      tyreSet: { count: vi.fn().mockReturnValue(0), findMany },
      $transaction: vi.fn((queries: unknown[]) => Promise.all(queries)),
    };

    await queryTyreSetsForList(
      prisma as never,
      't1',
      's1',
      { sortField: 'customerName', sortDirection: 'asc' },
      (row) => row,
      false,
    );

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('WHEN a set changed hands between a company and a person THEN the history names the company first', async () => {
    const prisma = {
      customer: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'company',
            type: 'COMPANY',
            company_name: 'Leitner Bau GmbH',
            first_name: 'Karin',
            last_name: 'Leitner',
          },
          {
            id: 'person',
            type: 'PRIVATE',
            company_name: null,
            first_name: 'Karin',
            last_name: 'Berger',
          },
        ]),
      },
    };

    const names = await loadOwnerChangeNames(prisma as never, 't1', [
      { id: 'e1', from_customer_id: 'company', to_customer_id: 'person' },
    ]);

    expect(names.get('e1')).toEqual({
      previousOwnerName: 'Leitner Bau GmbH (Karin Leitner)',
      newOwnerName: 'Karin Berger',
    });
  });
});
