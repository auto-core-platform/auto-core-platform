import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma, SalesOrderStatus } from '@prisma/client';
import { SalesPickService } from './sales-pick.service.js';

describe('SalesPickService.pick (AUT-1204 invoice race)', () => {
  it('refuses the pick when an invoice appears while it waits for the line lock', async () => {
    const openOrder = {
      id: 'order-1',
      status: SalesOrderStatus.CONFIRMED,
      invoice: null,
    };
    const invoicedOrder = { ...openOrder, invoice: { status: 'ISSUED' } };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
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
        findMany: jest.fn().mockResolvedValue([]),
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
      {} as never,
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

describe('SalesPickService on a delivered order (AUT-4530)', () => {
  const build = () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      salesOrder: {
        // The release reads the order first without, then with its status under the lock.
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          site_id: 'site-1',
          status: SalesOrderStatus.DELIVERED,
          invoice: null,
        }),
      },
      salesOrderItem: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrderItemPick: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrderItemReservation: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const stockMove = { moveWithinSite: jest.fn() };
    const service = new SalesPickService(
      prisma as never,
      stockMove as never,
      { resolvePrincipalUserId: jest.fn() } as never,
      { reserveOnHand: jest.fn() } as never,
      {} as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      {
        getSiteId: jest.fn().mockResolvedValue('site-1'),
        listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
      } as never,
      {} as never,
    );
    return { service, stockMove };
  };

  it.each([
    [
      'pick',
      (service: SalesPickService) =>
        service.pick({ orderId: 'order-1', itemId: 'item-1', quantity: 1 }),
    ],
    ['release', (service: SalesPickService) => service.releasePicks('order-1')],
  ])('refuses a %s and moves nothing', async (_name, run) => {
    const { service, stockMove } = build();

    await expect(run(service)).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_ALREADY_DELIVERED' },
    });
    expect(stockMove.moveWithinSite).not.toHaveBeenCalled();
  });
});

describe('SalesPickService.setPickedTotals (AUT-1205)', () => {
  const build = (item: {
    quantity: number;
    catalog_item_id: string | null;
  }) => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      salesOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: SalesOrderStatus.IN_PROGRESS,
          invoice: null,
          items: [],
        }),
      },
      salesOrderItem: {
        findMany: jest.fn().mockResolvedValue([{ id: 'item-1', ...item }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      salesOrderItemPick: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrderItemReservation: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const stockMove = { moveWithinSite: jest.fn() };
    const service = new SalesPickService(
      prisma as never,
      stockMove as never,
      { resolvePrincipalUserId: jest.fn() } as never,
      { reserveOnHand: jest.fn() } as never,
      {} as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      {} as never,
    );
    return { service, tx, stockMove };
  };
  const totals = (value: string) =>
    new Map([['item-1', new Prisma.Decimal(value)]]);

  it('refuses a total above the ordered quantity before anything moves', async () => {
    const { service, stockMove } = build({
      quantity: 3,
      catalog_item_id: 'cat-1',
    });

    const attempt = service.setPickedTotals('order-1', totals('4'));

    await expect(attempt).rejects.toMatchObject({
      response: { code: 'SALES_PICK_EXCEEDS_LINE' },
    });
    expect(stockMove.moveWithinSite).not.toHaveBeenCalled();
  });

  it('refuses a line without an article', async () => {
    const { service } = build({ quantity: 3, catalog_item_id: null });

    await expect(
      service.setPickedTotals('order-1', totals('1')),
    ).rejects.toMatchObject({
      response: { code: 'SALES_PICK_LINE_NOT_PICKABLE' },
    });
  });

  it('is a no-op when the total equals the open picked quantity', async () => {
    const { service, stockMove, tx } = build({
      quantity: 3,
      catalog_item_id: 'cat-1',
    });

    await service.setPickedTotals('order-1', totals('0'));

    expect(stockMove.moveWithinSite).not.toHaveBeenCalled();
    expect(tx.salesOrderItem.updateMany).toHaveBeenCalledTimes(1);
  });

  it('refuses an unknown line', async () => {
    const { service, tx } = build({ quantity: 3, catalog_item_id: 'cat-1' });
    tx.salesOrderItem.findMany.mockResolvedValue([]);

    await expect(
      service.setPickedTotals(
        'order-1',
        new Map([['other', new Prisma.Decimal(1)]]),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('SalesPickService.findScope (AUT-3356)', () => {
  const build = (siteId: string | null) =>
    new SalesPickService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { resolveSiteId: jest.fn().mockResolvedValue(siteId) } as never,
      {} as never,
    );

  it('returns the tenant and the active site', async () => {
    await expect(build('site-1').findScope()).resolves.toEqual({
      tenantId: 'tenant-1',
      siteId: 'site-1',
    });
  });

  it('returns nothing without an active site', async () => {
    await expect(build(null).findScope()).resolves.toBeUndefined();
  });
});
