import { Prisma } from '@prisma/client';
import { jest } from '@jest/globals';
import {
  releaseOrderReservations,
  releaseReservationsForSale,
} from './sales-order-reservation.helpers.js';

/** A transaction that records, in order, what takes a lock or reads the reservation. */
function recordingTx(calls: string[]) {
  const record = <T>(name: string, value: T) =>
    jest.fn(async () => {
      calls.push(name);
      return value;
    });
  return {
    $queryRaw: record('lock', []),
    salesOrderItemReservation: {
      findMany: record('read reservations', []),
    },
  } as unknown as Prisma.TransactionClient;
}

describe('releasing a sales order reservation (AUT-3363)', () => {
  it('locks the order before it reads the rows, also when there are none', async () => {
    const calls: string[] = [];

    await releaseOrderReservations(recordingTx(calls), 'tenant-1', 'order-1');

    expect(calls).toEqual(['lock', 'read reservations']);
  });

  it('locks the valuation of the sold articles before the release for an invoice', async () => {
    const calls: string[] = [];
    const lockForCostDecision = jest.fn(async () => {
      calls.push('valuation');
    });

    await releaseReservationsForSale(
      recordingTx(calls),
      {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        orderId: 'order-1',
        invoiceItems: [
          { catalog_item_id: 'part' },
          { catalog_item_id: null },
          { catalog_item_id: 'part' },
        ],
      },
      { lockForCostDecision },
    );

    expect(calls).toEqual(['valuation', 'lock', 'read reservations']);
    expect(lockForCostDecision).toHaveBeenCalledWith(
      expect.anything(),
      'tenant-1',
      [{ siteId: 'site-1', itemId: 'part' }],
    );
  });
});
