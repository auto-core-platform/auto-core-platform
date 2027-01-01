import { describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../prisma/prisma.service.js';
import { findLateCountRows } from './inventory-value-late-counts.js';

const row = (id: string, postingDate: string | null) => ({
  id,
  quantity: 1,
  cost_basis: 1,
  movement_group_id: null,
  posting_date: postingDate && new Date(`${postingDate}T00:00:00.000Z`),
  reversed_by: [],
});

describe('findLateCountRows', () => {
  it('leaves out differences booked on the day itself (AUT-4893)', async () => {
    const prisma = {
      inventoryCount: {
        findMany: jest.fn(async () => [{ count_number: 'IV-1' }]),
      },
      inventoryTransaction: {
        findMany: jest.fn(async () => [
          row('on-the-day', '2026-12-31'),
          row('later', '2027-01-05'),
          row('before-the-column', null),
        ]),
      },
    } as unknown as PrismaService;

    const rows = await findLateCountRows(prisma, {
      tenantId: 't-1',
      siteIds: ['site-1'],
      date: '2026-12-31',
      cutoff: new Date('2026-12-31T23:00:00.000Z'),
    });

    expect(rows.map(({ id }) => id)).toEqual(['later', 'before-the-column']);
  });
});
