import { describe, expect, it, jest } from '@jest/globals';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { loadFreeIncoming } from './replenishment-supply.js';

const d = (value: number) => new Prisma.Decimal(value);

const line = (
  status: PurchaseOrderStatus,
  quantity: number,
  extra: object = {},
) => ({
  catalog_item_id: 'item',
  quantity: d(quantity),
  quantity_received: d(0),
  sales_order_item_id: null,
  parts_reservation: null,
  purchase_order: {
    status,
    id: `po-${status}`,
    order_number: 'B-1',
    vendor: { name: 'V' },
  },
  ...extra,
});

/** `loadOnOrder` asks for SENT/PARTIAL only, the claim query for DRAFT too. */
function db(lines: ReturnType<typeof line>[]) {
  const findMany = jest.fn(
    (args: { where: { purchase_order: { status: { in: string[] } } } }) =>
      Promise.resolve(
        lines.filter((entry) =>
          args.where.purchase_order.status.in.includes(
            entry.purchase_order.status,
          ),
        ),
      ),
  );
  return {
    purchaseOrderItem: { findMany },
    stockTransferLine: { findMany: jest.fn(() => Promise.resolve([])) },
  } as never;
}

const incoming = async (lines: ReturnType<typeof line>[]) =>
  (await loadFreeIncoming(db(lines), 't1', 's1', ['item']))
    .get('item')
    ?.toNumber() ?? 0;

describe('loadFreeIncoming (AUT-3142)', () => {
  it('counts sent and draft orders', async () => {
    expect(
      await incoming([
        line(PurchaseOrderStatus.SENT, 3),
        line(PurchaseOrderStatus.DRAFT, 2),
      ]),
    ).toBe(5);
  });

  it('leaves out what a counter order or a workshop job claims', async () => {
    expect(
      await incoming([
        line(PurchaseOrderStatus.SENT, 4, { sales_order_item_id: 'so-line' }),
        line(PurchaseOrderStatus.SENT, 5, {
          parts_reservation: {
            status: 'ORDERED',
            quantity: d(2),
            quantity_received: d(0),
            detached_at: null,
          },
        }),
      ]),
    ).toBe(3);
  });
});
