import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { postCostCounterEntries } from './vehicle-purchase-cost-reversal.js';

const cost = (id: string, entry_type: string, amount: number) => ({
  id,
  entry_type,
  amount: new Prisma.Decimal(amount),
  cost_category: entry_type === 'ADJUSTMENT' ? 'PAINT' : null,
  supplier: null,
  document_reference: null,
});

describe('cost counter bookings of a cancelled purchase (AUT-4528)', () => {
  it('cancels every open preparation cost of the cycle and skips the cancelled ones', async () => {
    const since = new Date();
    const findMany = jest
      .fn<(args: unknown) => Promise<unknown[]>>()
      .mockResolvedValueOnce([
        cost('work', 'WORKSHOP_COST', 300),
        cost('paint', 'ADJUSTMENT', 200),
        cost('done', 'ADJUSTMENT', 50),
      ])
      .mockResolvedValueOnce([{ reversal_of_id: 'done' }]);
    const append = jest.fn<(input: unknown) => Promise<never>>();
    const tx = {
      vehicleLedgerEntry: { findMany },
    } as unknown as Prisma.TransactionClient;

    await postCostCounterEntries(
      tx,
      { append },
      { tenantId: 't1', vehicleId: 'v1', bookedSince: since, reason: 'Price' },
    );

    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { tenant_id: 't1', vehicle_id: 'v1', createdAt: { gte: since } },
    });
    expect(append.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({
        reversalOfId: 'work',
        entryType: 'WORKSHOP_COST',
        amount: new Prisma.Decimal(-300),
      }),
      expect.objectContaining({
        reversalOfId: 'paint',
        costCategory: 'PAINT',
        amount: new Prisma.Decimal(-200),
      }),
    ]);
  });
});
