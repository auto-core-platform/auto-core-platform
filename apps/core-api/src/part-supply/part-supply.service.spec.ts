import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { PartSupplyService } from './part-supply.service.js';

const NOW = new Date('2026-03-10T09:00:00.000Z');
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const qty = (value: number) => new Prisma.Decimal(value);

function orderItem(
  over: {
    id?: string;
    status?: PurchaseOrderStatus;
    expected?: string | null;
    received?: number;
  } = {},
) {
  const { id = 'po-1', status = PurchaseOrderStatus.SENT } = over;
  const expected = over.expected === undefined ? '2026-03-12' : over.expected;
  return {
    quantity: qty(2),
    quantity_received: qty(over.received ?? 0),
    purchase_order: {
      id,
      order_number: id.toUpperCase(),
      status,
      expected_delivery_date: expected ? day(expected) : null,
      vendor: { name: 'Hella' },
    },
  };
}

const transfer = (received: number) => ({
  id: 'tr-1',
  transfer_number: 'TR-0001',
  needed_by: day('2026-03-11'),
  from_site: { name: 'Wien' },
  lines: [
    {
      catalog_item_id: 'item-1',
      shipped_qty: qty(1),
      received_qty: qty(received),
      returned_qty: qty(0),
      returning_qty: qty(0),
      missing_qty: qty(0),
      lost_qty: qty(0),
    },
  ],
});

function workshopOrder(over: {
  items?: ReturnType<typeof orderItem>[];
  transfers?: ReturnType<typeof transfer>[];
  taskStatus?: string;
}) {
  return {
    stock_transfers: over.transfers ?? [],
    tasks: [
      {
        status: over.taskStatus ?? 'IN_PROGRESS',
        line_items: [
          {
            id: 'line-1',
            catalog_item_id: 'item-1',
            parts_reservations: (over.items ?? []).map((item) => ({
              quantity: qty(2),
              quantity_received: qty(0),
              purchase_order_item: item,
            })),
          },
        ],
      },
    ],
  };
}

function setup(rows: {
  workshop?: object | null;
  sales?: object | null;
  transferLines?: object[];
}) {
  const findTransferLines = jest
    .fn<(args: object) => Promise<object[]>>()
    .mockResolvedValue(rows.transferLines ?? []);
  const findWorkshop = jest
    .fn<(args: object) => Promise<object | null>>()
    .mockResolvedValue(rows.workshop ?? null);
  const findSales = jest
    .fn<(args: object) => Promise<object | null>>()
    .mockResolvedValue(rows.sales ?? null);
  const service = new PartSupplyService(
    {
      workshopOrder: { findFirst: findWorkshop },
      salesOrder: { findFirst: findSales },
      stockTransferLine: { findMany: findTransferLines },
    } as never,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    {
      getSiteId: () => Promise.resolve('site-1'),
      listAuthorizedSiteIds: () => Promise.resolve(['site-1']),
    } as never,
  );
  return { service, findWorkshop, findSales, findTransferLines };
}

describe('PartSupplyService', () => {
  it('reads tenant and site scoped, without unit costs', async () => {
    const { service, findWorkshop, findSales } = setup({
      workshop: workshopOrder({}),
      sales: { status: 'CONFIRMED', items: [] },
    });

    await service.forWorkshopOrder('wo-1', NOW);
    await service.forSalesOrder('so-1', NOW);

    expect(findWorkshop.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
    });
    expect(findSales.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: 'so-1',
        tenant_id: 'tenant-1',
        site_id: { in: ['site-1'] },
      },
    });
    const queries = JSON.stringify([
      findWorkshop.mock.calls,
      findSales.mock.calls,
    ]);
    expect(queries).not.toMatch(/unit_cost|unit_price|cost_price/);
  });

  it('names the requested transfer of a missing part, read in tenant and site scope', async () => {
    const workshop = workshopOrder({});
    Object.assign(workshop.tasks[0].line_items[0], {
      type: 'PART',
      part_execution_status: 'REQUESTED',
      quantity: qty(2),
    });
    const { service, findTransferLines } = setup({
      workshop,
      transferLines: [
        {
          catalog_item_id: 'item-1',
          requested_qty: qty(2),
          transfer: {
            id: 'tr-2',
            transfer_number: 'TR-0002',
            status: 'REQUESTED',
            workshop_order_id: 'wo-1',
            from_site: { name: 'Graz' },
          },
        },
      ],
    });

    const { stock } = await service.forWorkshopOrder('wo-1', NOW);

    expect(stock).toEqual([
      {
        lineId: 'line-1',
        state: 'MISSING',
        missingQty: 2,
        openTransfers: [
          {
            transferId: 'tr-2',
            transferNumber: 'TR-0002',
            fromSiteName: 'Graz',
            status: 'REQUESTED',
          },
        ],
      },
    ]);
    expect(findTransferLines.mock.calls[0]?.[0]).toMatchObject({
      where: {
        tenant_id: 'tenant-1',
        catalog_item_id: { in: ['item-1'] },
        transfer: {
          tenant_id: 'tenant-1',
          to_site_id: 'site-1',
          workshop_order_id: { in: ['wo-1'] },
        },
      },
    });
  });

  it('answers 404 for an order outside the scope', async () => {
    const { service } = setup({});

    await expect(service.forWorkshopOrder('wo-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.forSalesOrder('so-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([
    ['2026-03-09', true],
    ['2026-03-10', false],
    [null, false],
  ])('marks a delivery day of %s as overdue: %s', async (expected, overdue) => {
    const { service } = setup({
      workshop: workshopOrder({ items: [orderItem({ expected })] }),
    });

    const { lines } = await service.forWorkshopOrder('wo-1', NOW);

    expect(lines[0]?.orders[0]).toMatchObject({
      expectedDate: expected,
      overdue,
    });
  });

  it('lists only orders that still bring something, each once', async () => {
    const { service } = setup({
      workshop: workshopOrder({
        items: [
          orderItem({ id: 'draft', status: PurchaseOrderStatus.DRAFT }),
          orderItem({ id: 'gone', status: PurchaseOrderStatus.CANCELLED }),
          orderItem({ id: 'done', status: PurchaseOrderStatus.COMPLETED }),
          orderItem({ id: 'here', received: 2 }),
          orderItem({ id: 'part', status: PurchaseOrderStatus.PARTIAL }),
          orderItem({ id: 'part', status: PurchaseOrderStatus.PARTIAL }),
        ],
      }),
    });

    const { lines } = await service.forWorkshopOrder('wo-1', NOW);

    expect(lines[0]?.orders.map((order) => order.purchaseOrderId)).toEqual([
      'part',
    ]);
  });

  it('adds a shipped transfer to the line of the same article', async () => {
    const { service } = setup({
      workshop: workshopOrder({ transfers: [transfer(0)] }),
    });

    await expect(service.forWorkshopOrder('wo-1', NOW)).resolves.toEqual({
      lines: [
        {
          lineId: 'line-1',
          orders: [],
          transfers: [
            {
              transferId: 'tr-1',
              transferNumber: 'TR-0001',
              fromSiteName: 'Wien',
              neededBy: '2026-03-11',
            },
          ],
        },
      ],
      missingLineIds: [],
      stock: [],
    });
  });

  it.each([
    ['the units are received', { transfers: [transfer(1)] }],
    ['the task is done', { transfers: [transfer(0)], taskStatus: 'DONE' }],
    ['nothing is on the way', {}],
  ])('lists no line when %s', async (_name, over) => {
    const { service } = setup({ workshop: workshopOrder(over) });

    await expect(service.forWorkshopOrder('wo-1', NOW)).resolves.toEqual({
      lines: [],
      missingLineIds: [],
      stock: [],
    });
  });

  it.each(['CANCELLED', 'INVOICED', 'DELIVERED'])(
    'lists nothing for a %s sales order',
    async (status) => {
      const { service } = setup({
        sales: {
          status,
          items: [{ id: 'i-1', purchase_order_items: [orderItem()] }],
        },
      });

      await expect(service.forSalesOrder('so-1', NOW)).resolves.toEqual({
        lines: [],
        missingLineIds: [],
        stock: [],
      });
    },
  );

  it('names a requested part as missing', async () => {
    const workshop = workshopOrder({});
    Object.assign(workshop.tasks[0].line_items[0], {
      type: 'PART',
      part_execution_status: 'REQUESTED',
    });
    const { service } = setup({ workshop });

    await expect(service.forWorkshopOrder('wo-1', NOW)).resolves.toMatchObject({
      missingLineIds: ['line-1'],
    });
  });
});
