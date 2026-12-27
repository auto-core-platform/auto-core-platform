import { describe, expect, it, jest } from '@jest/globals';
import { PurchaseDeliveryService } from './purchase-delivery.service.js';

describe('PurchaseDeliveryService.receive', () => {
  it('takes the locks of all orders, in booking order, before the first booking (AUT-3363)', async () => {
    const calls: string[] = [];
    const tx = {
      purchaseOrder: {
        findMany: jest.fn(async () => [{ id: 'po-a' }, { id: 'po-b' }]),
      },
    };
    const receipts = {
      lockReceiptsInTransaction: jest.fn(
        async (_tx: unknown, orders: Array<{ orderId: string }>) => {
          calls.push(`lock ${orders.map((o) => o.orderId).join(',')}`);
        },
      ),
      receiveItemsInTransaction: jest.fn(
        async (_tx: unknown, orderId: string) => {
          calls.push(`book ${orderId}`);
          return { pushRowIds: [] };
        },
      ),
    };
    const service = new PurchaseDeliveryService(
      {
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
      } as never,
      {
        getTenantId: async () => 'tenant-1',
        getAuthenticatedUser: () => undefined,
      } as never,
      { getSiteId: async () => 'site-1' } as never,
      { wakeUp: jest.fn(async () => undefined) } as never,
      receipts as never,
    );

    await service.receive({
      vendorId: 'vendor-1',
      orders: [
        { orderId: 'po-b', items: [{ itemId: 'poi-2', quantity: 1 }] },
        { orderId: 'po-a', items: [{ itemId: 'poi-1', quantity: 1 }] },
      ],
    });

    expect(calls).toEqual(['lock po-a,po-b', 'book po-a', 'book po-b']);
  });
});
