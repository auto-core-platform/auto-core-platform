import { describe, expect, it, vi, type Mock } from 'vitest';
import { Prisma } from '@prisma/client';

import { complainAboutCancelledGoods } from './purchase-billed-goods.cancel.js';

const d = (value: number) => new Prisma.Decimal(value);

/** Two posted bill lines wait for 4 pieces each; 2 of the 10 billed pieces arrived. */
function waiting(
  complained: Record<string, number> = {},
  extra: Record<string, unknown> = {},
) {
  const purchase_order_item = {
    id: 'item',
    quantity_received: d(2),
    unit_cost: d(10),
    purchase_invoice_lines: [{ quantity: d(10) }],
  };
  const line = (id: string) => ({
    id,
    purchase_order_item_id: 'item',
    shortage_quantity: d(4),
    complaint_quantity: d(complained[id] ?? 0),
    cancelled_quantity: d(0),
    released_quantity: d(0),
    price_choice: null,
    unit_price: d(10),
    tax_rate: d(20),
    purchase_order_item,
    ...extra,
  });
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const findMany = vi.fn().mockResolvedValue([line('new'), line('old')]);
  const orderItemUpdate = vi.fn().mockResolvedValue({ count: 1 });
  const tx = {
    purchaseInvoiceLine: { findMany, updateMany },
    purchaseOrderItem: { updateMany: orderItemUpdate },
  } as unknown as Prisma.TransactionClient;
  return { tx, findMany, updateMany, orderItemUpdate };
}

const credited = (updateMany: Mock) =>
  updateMany.mock.calls.flatMap(([args]) =>
    args.data.expected_credit
      ? [[args.where.id, args.data.expected_credit.increment.toString()]]
      : [],
  );

const givenBack = (orderItemUpdate: Mock) =>
  orderItemUpdate.mock.calls.map(([args]) =>
    args.data.quantity_invoiced.decrement.toString(),
  );

describe('cancelling billed goods (AUT-4594)', () => {
  it('refuses without a complaint and names the quantity', async () => {
    const { tx, updateMany } = waiting();

    await expect(
      complainAboutCancelledGoods(
        tx,
        't',
        [{ itemId: 'item', stillExpected: 0 }],
        false,
      ),
    ).rejects.toMatchObject({
      response: { code: 'PURCHASE_ORDER_BILLED_NOT_RECEIVED', quantity: '8' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('turns only what is no longer expected into a complaint, newest bill first', async () => {
    const { tx, updateMany } = waiting();

    await complainAboutCancelledGoods(
      tx,
      't',
      [{ itemId: 'item', stillExpected: 3 }],
      true,
    );

    expect(credited(updateMany)).toEqual([
      ['new', '48'],
      ['old', '12'],
    ]);
  });

  it('counts an earlier partial complaint and complains only about the rest', async () => {
    const { tx, updateMany } = waiting({ new: 1 });

    await complainAboutCancelledGoods(
      tx,
      't',
      [{ itemId: 'item', stillExpected: 3 }],
      true,
    );

    // 8 billed and missing, 3 still expected, 1 already complained about: 4 more.
    expect(credited(updateMany)).toEqual([
      ['new', '36'],
      ['old', '12'],
    ]);
  });

  it('does nothing while every billed piece is still expected, or nothing changes', async () => {
    const { tx, findMany, updateMany } = waiting();

    await complainAboutCancelledGoods(tx, 't', [], false);
    expect(findMany).not.toHaveBeenCalled();
    await complainAboutCancelledGoods(
      tx,
      't',
      [{ itemId: 'item', stillExpected: 8 }],
      false,
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('credits cancelled pieces at the order price when the price is already complained about', async () => {
    // Ordered at 10.00, billed at 11.00: posting already credits 1.00 on every billed piece.
    const { tx, updateMany } = waiting(
      {},
      { unit_price: d(11), price_choice: 'COMPLAINT' },
    );

    await complainAboutCancelledGoods(
      tx,
      't',
      [{ itemId: 'item', stillExpected: 4 }],
      true,
    );

    expect(credited(updateMany)).toEqual([['new', '48']]);
  });

  it('gives cancelled goods back to the order line at once', async () => {
    const { tx, orderItemUpdate } = waiting();

    await complainAboutCancelledGoods(
      tx,
      't',
      [{ itemId: 'item', stillExpected: 3 }],
      true,
    );

    expect(givenBack(orderItemUpdate)).toEqual(['4', '1']);
  });

  it('releases pieces complained about at posting without asking again', async () => {
    const { tx, updateMany, orderItemUpdate } = waiting({ new: 4, old: 4 });

    await complainAboutCancelledGoods(
      tx,
      't',
      [{ itemId: 'item', stillExpected: 0 }],
      false,
    );

    expect(credited(updateMany)).toEqual([]);
    expect(givenBack(orderItemUpdate)).toEqual(['4', '4']);
  });
});
