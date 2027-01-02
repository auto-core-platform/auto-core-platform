import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  lockOrdersForReceipt,
  releaseOrderReservations,
  releaseReservationsForSale,
} from './sales-order-reservation.helpers.js';

/** A transaction that records, in order, what takes a lock or reads the reservation. */
function recordingTx(calls: string[]) {
  const record = <T>(name: string, value: T) =>
    vi.fn(async () => {
      calls.push(name);
      return value;
    });
  return {
    $queryRaw: record('lock', []),
    salesOrderItem: {
      // The receipt asks for the orders of its lines, the stock lock for the articles of the orders.
      findMany: vi.fn(async ({ where }: { where: { id?: unknown } }) => {
        if (where.id) {
          calls.push('read lines of the receipt');
          return [{ sales_order_id: 'order-2' }, { sales_order_id: 'order-1' }];
        }
        calls.push('read order lines');
        return [
          { catalog_item_id: 'part', sales_order: { site_id: 'site-1' } },
        ];
      }),
    },
    inventoryStock: { findMany: record('read stock', [{ id: 'stock-1' }]) },
    salesOrderItemReservation: {
      findMany: record('read reservations', []),
    },
  } as unknown as Prisma.TransactionClient;
}

describe('releasing a sales order reservation (AUT-3363)', () => {
  it('locks order and stock before it reads the rows, also when there are none', async () => {
    const calls: string[] = [];

    await releaseOrderReservations(recordingTx(calls), 'tenant-1', 'order-1');

    expect(calls).toEqual([
      'lock',
      'read order lines',
      'read stock',
      'lock',
      'read reservations',
    ]);
  });

  it('locks the valuation of the sold articles before the release for an invoice', async () => {
    const calls: string[] = [];
    const lockForCostDecision = vi.fn(async () => {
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

    expect(calls[0]).toBe('valuation');
    expect(calls.at(-1)).toBe('read reservations');
    expect(lockForCostDecision).toHaveBeenCalledWith(
      expect.anything(),
      'tenant-1',
      [{ siteId: 'site-1', itemId: 'part' }],
    );
  });

  it('takes order rows, then valuation, then stock for a receipt that serves customer orders', async () => {
    const calls: string[] = [];
    const lockForCostDecision = vi.fn(async () => {
      calls.push('valuation');
    });

    await lockOrdersForReceipt(
      recordingTx(calls),
      {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        salesOrderItemIds: ['line-2', 'line-1'],
        receivedItemIds: ['part'],
      },
      { lockForCostDecision },
    );

    expect(calls).toEqual([
      'read lines of the receipt',
      'lock',
      'lock',
      'valuation',
      'read order lines',
      'read stock',
      'lock',
    ]);
  });

  it.each([
    {
      receipt: 'without customer orders',
      items: ['part-b', 'part-a'],
      calls: ['valuation', 'read stock', 'lock'],
    },
    { receipt: 'that books no article', items: [], calls: [] },
  ])(
    'locks all received articles before booking a receipt $receipt',
    async ({ items, calls: expected }) => {
      const calls: string[] = [];
      const lockForCostDecision = vi.fn(async () => {
        calls.push('valuation');
      });
      const tx = recordingTx(calls);

      await lockOrdersForReceipt(
        tx,
        {
          tenantId: 'tenant-1',
          siteId: 'site-1',
          salesOrderItemIds: [],
          receivedItemIds: items,
        },
        { lockForCostDecision },
      );

      expect(calls).toEqual(expected);
      if (items.length > 0) {
        expect(tx.inventoryStock.findMany).toHaveBeenCalledWith({
          where: {
            tenant_id: 'tenant-1',
            site_id: { in: ['site-1'] },
            catalog_item_id: { in: items },
          },
          select: { id: true },
        });
      }
    },
  );
});
