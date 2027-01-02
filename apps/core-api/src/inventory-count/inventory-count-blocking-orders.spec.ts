import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadBlockingOrders } from './inventory-count-blocking-orders.js';

import Decimal = Prisma.Decimal;

describe('loadBlockingOrders (AUT-3152)', () => {
  const access = { tenantId: 'tenant-1', siteId: 'site-1' };

  function db(
    picks: unknown[] = [],
    reserved: unknown[] = [],
    transferHolds: unknown[] = [],
  ) {
    const findTransferHolds = vi.fn((_args: unknown) =>
      Promise.resolve(transferHolds),
    );
    const findReservations = vi.fn((_args: unknown) => Promise.resolve([]));
    const findPicks = vi.fn((_args: unknown) => Promise.resolve(picks));
    const prisma = {
      partsReservation: { findMany: findReservations },
      salesOrderItemPick: { findMany: findPicks },
      stockTransferReservation: { findMany: findTransferHolds },
      salesOrderItemReservation: {
        findMany: vi.fn((_args: unknown) => Promise.resolve(reserved)),
      },
    } as unknown as PrismaService;
    return { prisma, findReservations, findPicks, findTransferHolds };
  }

  const pick = (released: number) => ({
    catalog_item_id: 'item-1',
    pick_location_id: 'bin-1',
    quantity: new Decimal(3),
    released_quantity: new Decimal(released),
    consumed_quantity: new Decimal(0),
    sales_order_item: {
      sales_order: { id: 'so-1', order_number: 'SO-1' },
    },
  });

  it('asks only for orders of the caller tenant and site', async () => {
    const { prisma, findReservations, findPicks } = db();

    await loadBlockingOrders(prisma, access, [
      { itemId: 'item-1', locationId: 'bin-1' },
    ]);

    expect(findReservations.mock.calls[0][0]).toMatchObject({
      where: {
        tenant_id: 'tenant-1',
        workshop_task_line_item: {
          workshop_task: {
            workshop_order: { tenant_id: 'tenant-1', site_id: 'site-1' },
          },
        },
      },
    });
    expect(findPicks.mock.calls[0][0]).toMatchObject({
      where: { tenant_id: 'tenant-1', site_id: 'site-1' },
    });
  });

  it('names the confirmed sales order that reserves stock of the bin (AUT-3363)', async () => {
    const { prisma } = db(
      [],
      [
        {
          catalog_item_id: 'item-1',
          location_id: 'bin-1',
          quantity: new Decimal(1),
          sales_order_item: {
            sales_order: { id: 'so-2', order_number: 'SO-2' },
          },
        },
      ],
    );
    const line = { itemId: 'item-1', locationId: 'bin-1' };

    const ordersOf = await loadBlockingOrders(prisma, access, [line]);

    expect(ordersOf(line)).toEqual([
      {
        kind: 'SALES',
        orderId: 'so-2',
        orderNumber: 'SO-2',
        quantity: new Decimal(1),
      },
    ]);
  });

  it('sums the open sales pick quantity per order and skips released picks', async () => {
    const { prisma } = db([pick(1), pick(0), pick(3)]);
    const line = { itemId: 'item-1', locationId: 'bin-1' };

    const ordersOf = await loadBlockingOrders(prisma, access, [line]);

    expect(
      ordersOf(line).map((order) => [
        order.kind,
        order.orderNumber,
        order.quantity.toString(),
      ]),
    ).toEqual([['SALES', 'SO-1', '5']]);
  });

  it('names the stock transfer that holds the bin (AUT-3548)', async () => {
    const hold = {
      catalog_item_id: 'item-1',
      location_id: 'bin-1',
      quantity: new Decimal(1),
      transfer: { id: 't-1', transfer_number: 'TR-2026-0001' },
    };
    const { prisma, findTransferHolds } = db([], [], [hold, hold]);
    const line = { itemId: 'item-1', locationId: 'bin-1' };

    const ordersOf = await loadBlockingOrders(prisma, access, [line]);

    expect(findTransferHolds.mock.calls[0][0]).toMatchObject({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        catalog_item_id: { in: ['item-1'] },
        location_id: { in: ['bin-1'] },
        released_at: null,
      },
    });
    expect(ordersOf(line)).toEqual([
      {
        kind: 'TRANSFER',
        orderId: 't-1',
        orderNumber: 'TR-2026-0001',
        quantity: new Decimal(2),
      },
    ]);
  });

  it('reads nothing when no line is blocked', async () => {
    const { prisma, findReservations, findPicks } = db();

    await loadBlockingOrders(prisma, access, []);

    expect(findReservations).not.toHaveBeenCalled();
    expect(findPicks).not.toHaveBeenCalled();
  });
});
