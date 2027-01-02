import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  reportVehicleRefundsAfterSale,
  type RefundReportStore,
} from './report-vehicle-refunds-after-sale.js';

const bookedAt = new Date();
const row = (
  entry_type: 'SALE' | 'PURCHASE',
  amount: number,
  reversal_of_id: string | null = null,
) => ({ entry_type, amount: new Prisma.Decimal(amount), reversal_of_id });

function storeWith(movements: ReturnType<typeof row>[]) {
  const store = {
    vehicleTransportClaim: {
      findMany: vi
        .fn<RefundReportStore['vehicleTransportClaim']['findMany']>()
        .mockResolvedValue([
          { id: 'claim-1', tenant_id: 't-1', refund_ledger_entry_id: 'e-1' },
        ]),
    },
    vehicleLedgerEntry: {
      findFirst: vi
        .fn<RefundReportStore['vehicleLedgerEntry']['findFirst']>()
        .mockResolvedValue({
          id: 'e-1',
          vehicle_id: 'veh-1',
          amount: new Prisma.Decimal(-550),
          createdAt: bookedAt,
        }),
      findMany: vi
        .fn<RefundReportStore['vehicleLedgerEntry']['findMany']>()
        .mockResolvedValue(movements),
    },
  };
  return store;
}

/** Newest first, as the report asks for them. */
const sold = [row('SALE', -12000), row('PURCHASE', 10000)];

describe('report of refunds booked after the car left the stock (AUT-4660)', () => {
  it('lists the entry of a refund booked after the sale', async () => {
    await expect(
      reportVehicleRefundsAfterSale(storeWith(sold)),
    ).resolves.toEqual([
      {
        tenantId: 't-1',
        claimId: 'claim-1',
        vehicleId: 'veh-1',
        ledgerEntryId: 'e-1',
        amount: '-550.00',
        bookedAt: bookedAt.toISOString(),
      },
    ]);
  });

  it('lists the entry of a refund booked after the purchase was cancelled', async () => {
    const store = storeWith([
      row('PURCHASE', -10000, 'p-1'),
      row('PURCHASE', 10000),
    ]);
    await expect(reportVehicleRefundsAfterSale(store)).resolves.toHaveLength(1);
  });

  it.each([
    ['before any sale', [row('PURCHASE', 10000)]],
    ['after the sale was reversed', [row('SALE', 12000, 's-1'), ...sold]],
    ['after the car was bought again', [row('PURCHASE', 8000), ...sold]],
    [
      'after a lower value correction',
      [row('PURCHASE', -500), row('PURCHASE', 10000)],
    ],
  ])('lists nothing for a refund %s', async (_name, movements) => {
    await expect(
      reportVehicleRefundsAfterSale(storeWith(movements)),
    ).resolves.toEqual([]);
  });
});
