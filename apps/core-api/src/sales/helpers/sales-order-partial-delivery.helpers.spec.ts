import { describe, expect, it, jest } from '@jest/globals';
import { DiscountType, Prisma } from '@prisma/client';
import {
  deliverableQuantities,
  splitOffMissingQuantities,
  splitSalesOrderLine,
  withListPrices,
} from './sales-order-partial-delivery.helpers.js';

const d = (value: number | string) => new Prisma.Decimal(value);

const line = (
  quantity: string,
  unitPrice: string,
  total: string,
  discount: [DiscountType, string] | null = null,
) => ({
  quantity: d(quantity),
  unit_price: d(unitPrice),
  total: d(total),
  line_discount_type: discount?.[0] ?? null,
  line_discount_value: discount ? d(discount[1]) : null,
});

const shape = (part: ReturnType<typeof splitSalesOrderLine>['delivered']) => [
  part.line_discount_type,
  part.line_discount_value?.toString() ?? null,
  part.total.toFixed(2),
];

describe('splitSalesOrderLine (AUT-3373)', () => {
  it('keeps the percentage on both parts when the totals add up', () => {
    const { delivered, missing } = splitSalesOrderLine(
      line('5', '10.00', '45.00', [DiscountType.PERCENTAGE, '10']),
      d(2),
    );
    expect(shape(delivered)).toEqual(['PERCENTAGE', '10', '18.00']);
    expect(shape(missing)).toEqual(['PERCENTAGE', '10', '27.00']);
  });

  it('shares a flat discount by quantity', () => {
    const { delivered, missing } = splitSalesOrderLine(
      line('3', '20.00', '50.00', [DiscountType.FLAT_AMOUNT, '10']),
      d(1),
    );
    expect(shape(delivered)).toEqual(['FLAT_AMOUNT', '3.33', '16.67']);
    expect(shape(missing)).toEqual(['FLAT_AMOUNT', '6.67', '33.33']);
  });

  it('WHEN a percentage would round a cent away THEN one part carries it as a flat discount', () => {
    // 2 x 10.05 less 10 % is 18.09, but each half alone is 9.04 (the 1.005 discount rounds up) and would give 18.08.
    const { delivered, missing } = splitSalesOrderLine(
      line('2', '10.05', '18.09', [DiscountType.PERCENTAGE, '10']),
      d(1),
    );
    expect(delivered.total.add(missing.total).toFixed(2)).toBe('18.09');
    expect(shape(delivered)).toEqual(['PERCENTAGE', '10', '9.04']);
    expect(shape(missing)).toEqual(['FLAT_AMOUNT', '1', '9.05']);
  });

  it('WHEN fractional quantities round up on both sides THEN the sum still is the line total', () => {
    // 1 x 0.01 as two halves: each half alone would round to 0.01.
    const { delivered, missing } = splitSalesOrderLine(
      line('1', '0.01', '0.01'),
      d('0.5'),
    );
    expect(delivered.total.add(missing.total).toFixed(2)).toBe('0.01');
  });
});

describe('deliverableQuantities (AUT-3373)', () => {
  const lines = [
    { id: 'a', catalog_item_id: 'filter', quantity: d(2) },
    { id: 'b', catalog_item_id: 'filter', quantity: d(3) },
    { id: 'c', catalog_item_id: 'pads', quantity: d(1) },
    { id: 'd', catalog_item_id: null, quantity: d(4) },
  ];
  const result = (picked: [string, number][], free: [string, number][]) =>
    [
      ...deliverableQuantities(
        lines,
        new Map(picked.map(([id, qty]) => [id, d(qty)])),
        new Map(free.map(([id, qty]) => [id, d(qty)])),
      ).values(),
    ].map(Number);

  it('gives free stock to the lines in order; lines without a part need none', () => {
    expect(result([], [['filter', 4]])).toEqual([2, 2, 0, 4]);
  });

  it('keeps what was picked for a line on that line', () => {
    expect(result([['b', 2]], [['filter', 1]])).toEqual([1, 2, 0, 4]);
  });
});

describe('splitOffMissingQuantities of a delivered order (AUT-4530)', () => {
  it('refuses the split and writes nothing', async () => {
    const tx = {
      $queryRaw: jest.fn(async () => []),
      salesOrder: {
        findFirstOrThrow: jest.fn(async () => ({
          status: 'DELIVERED',
          invoice: null,
          items: [],
        })),
        create: jest.fn(),
      },
      salesOrderItem: { findMany: jest.fn(async () => []) },
      salesOrderItemReservation: { findMany: jest.fn(async () => []) },
    };

    await expect(
      splitOffMissingQuantities(tx as unknown as Prisma.TransactionClient, {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        orderId: 'order-1',
        auditService: { recordTenantMutation: jest.fn() } as never,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_ALREADY_DELIVERED' },
    });
    expect(tx.salesOrder.create).not.toHaveBeenCalled();
  });
});

describe('splitOffMissingQuantities with a reservation (AUT-3363)', () => {
  it.each([
    { ordered: 2, followUps: 0, does: 'counts its own hold as deliverable' },
    { ordered: 3, followUps: 1, does: 'keeps the stock from the follow-up' },
  ])(
    '$does and holds it again; a follow-up keeps the order number (AUT-4910)',
    async ({ ordered, followUps }) => {
      const stock = {
        id: 'stock-1',
        site_id: 'site-1',
        catalog_item_id: 'part',
        location_id: 'bin-1',
        quantity_on_hand: d(2),
        quantity_reserved: d(2),
        location: { code: 'R-12' },
      };
      const held = {
        id: 'res-1',
        sales_order_item_id: 'line-1',
        site_id: 'site-1',
        catalog_item_id: 'part',
        location_id: 'bin-1',
        quantity: d(2),
      };
      let reservations = [held];
      const order = {
        status: 'CONFIRMED',
        invoice: null,
        // AUT-4910: the follow-up order keeps it.
        payer_order_number: 'PO-1',
        items: [
          {
            id: 'line-1',
            catalog_item_id: 'part',
            ...line(String(ordered), '10', String(ordered * 10)),
            tax_rate: d(20),
            picks: [],
          },
        ],
      };
      const followUp = {
        status: 'CONFIRMED',
        items: [
          { id: 'line-2', catalog_item_id: 'part', quantity: d(1), picks: [] },
        ],
      };
      // Which order each line belongs to: a release frees only the rows of the order it names.
      const lineOf: Record<string, string> = {
        'order-1': 'line-1',
        'order-2': 'line-2',
      };
      const tx = {
        $queryRaw: jest.fn(async () => []),
        salesOrder: {
          findFirstOrThrow: jest.fn(async () => order),
          findFirst: jest.fn(async ({ where }: { where: { id: string } }) =>
            where.id === 'order-2' ? followUp : order,
          ),
          create: jest.fn(async (_args: object) => ({
            id: 'order-2',
            order_number: 'SO-2',
            items: [{ id: 'line-2' }],
          })),
          updateMany: jest.fn(),
        },
        financeSettings: {
          upsert: jest.fn(),
          update: jest.fn(async () => ({
            sales_order_prefix: 'SO-',
            next_sales_order_number: 2,
          })),
        },
        invoiceDownPayment: { findMany: jest.fn(async () => []) },
        purchaseOrderItem: { updateMany: jest.fn(), fields: { quantity: 0 } },
        salesOrderItem: {
          findMany: jest.fn(async () => [
            { catalog_item_id: 'part', sales_order: { site_id: 'site-1' } },
          ]),
          updateMany: jest.fn(async () => ({ count: 1 })),
          aggregate: jest.fn(async () => ({ _sum: { total: d(20) } })),
        },
        salesOrderItemPick: { findMany: jest.fn(async () => []) },
        salesOrderItemReservation: {
          findMany: jest.fn(
            async ({
              where,
            }: {
              where: { sales_order_item: { sales_order_id: string } };
            }) =>
              reservations.filter(
                (row) =>
                  row.sales_order_item_id ===
                  lineOf[where.sales_order_item.sales_order_id],
              ),
          ),
          deleteMany: jest.fn(
            async ({ where }: { where: { id: { in: string[] } } }) => {
              reservations = reservations.filter(
                (row) => !where.id.in.includes(row.id),
              );
            },
          ),
          create: jest.fn(async ({ data }: { data: typeof held }) => {
            reservations.push(data);
          }),
        },
        inventoryStock: {
          findMany: jest.fn(async () => [{ ...stock }]),
          updateMany: jest.fn(
            async ({
              data,
            }: {
              data: { quantity_reserved: { increment: Prisma.Decimal } };
            }) => {
              stock.quantity_reserved = stock.quantity_reserved.add(
                data.quantity_reserved.increment,
              );
              return { count: 1 };
            },
          ),
        },
      };

      await splitOffMissingQuantities(
        tx as unknown as Prisma.TransactionClient,
        {
          tenantId: 'tenant-1',
          siteId: 'site-1',
          orderId: 'order-1',
          auditService: { recordTenantMutation: jest.fn() } as never,
        },
      );

      expect(tx.salesOrder.create).toHaveBeenCalledTimes(followUps);
      if (followUps > 0) {
        expect(tx.salesOrder.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ payer_order_number: 'PO-1' }),
          }),
        );
      }
      expect(stock.quantity_reserved.toNumber()).toBe(2);
      expect(reservations).toEqual([
        expect.objectContaining({
          sales_order_item_id: 'line-1',
          quantity: d(2),
        }),
      ]);
    },
  );
});

describe('withListPrices (AUT-4908)', () => {
  it('gives each delivered part the list price of its article, which the old-part VAT counts from', async () => {
    const findMany = jest.fn(() =>
      Promise.resolve([{ id: 'starter', retail_price: d(1000) }]),
    );
    const listed = await withListPrices(
      { catalogItem: { findMany } } as never,
      'tenant-1',
      [{ catalog_item_id: 'starter' }, { catalog_item_id: null }],
    );

    expect(
      listed.map((part) => part.catalog_item?.retail_price.toString() ?? null),
    ).toEqual(['1000', null]);
  });
});
