import { UnprocessableEntityException } from '@nestjs/common';
import { SalesOrderStatus } from '@prisma/client';
import { SalesPickService } from './sales-pick.service.js';

describe('SalesPickService.pick (AUT-1204 invoice race)', () => {
  it('refuses the pick when an invoice appears while it waits for the line lock', async () => {
    const openOrder = {
      id: 'order-1',
      status: SalesOrderStatus.CONFIRMED,
      invoice: null,
    };
    const invoicedOrder = { ...openOrder, invoice: { id: 'invoice-1' } };
    const tx = {
      salesOrder: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(openOrder)
          .mockResolvedValueOnce(invoicedOrder),
      },
      salesOrderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          catalog_item_id: 'cat-1',
          quantity: 3,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const stockMove = { moveWithinSite: jest.fn() };
    const atp = { reserveOnHand: jest.fn() };
    const ledger = { resolvePrincipalUserId: jest.fn() };
    const service = new SalesPickService(
      prisma as never,
      stockMove as never,
      ledger as never,
      atp as never,
      {} as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
    );

    const attempt = service.pick({
      orderId: 'order-1',
      itemId: 'item-1',
      quantity: 1,
    });

    await expect(attempt).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(attempt).rejects.toMatchObject({
      response: { code: 'SALES_PICK_ORDER_CLOSED' },
    });
    expect(tx.salesOrder.findFirst).toHaveBeenCalledTimes(2);
    expect(tx.salesOrderItem.updateMany).toHaveBeenCalledTimes(1);
    expect(stockMove.moveWithinSite).not.toHaveBeenCalled();
    expect(atp.reserveOnHand).not.toHaveBeenCalled();
    expect(ledger.resolvePrincipalUserId).not.toHaveBeenCalled();
  });
});
