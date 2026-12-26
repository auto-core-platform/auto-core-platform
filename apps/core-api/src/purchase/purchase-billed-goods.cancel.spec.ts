import { Prisma } from '@prisma/client';

import { complainAboutCancelledGoods } from './purchase-billed-goods.cancel.js';

const d = (value: number) => new Prisma.Decimal(value);

/** Two posted bill lines wait for 4 pieces each; 2 of the 10 billed pieces arrived. */
function waiting(complained: Record<string, number> = {}) {
  const purchase_order_item = {
    id: 'item',
    quantity_received: d(2),
    purchase_invoice_lines: [{ quantity: d(10) }],
  };
  const line = (id: string) => ({
    id,
    purchase_order_item_id: 'item',
    shortage_quantity: d(4),
    complaint_quantity: d(complained[id] ?? 0),
    unit_price: d(10),
    tax_rate: d(20),
    purchase_order_item,
  });
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findMany = jest.fn().mockResolvedValue([line('new'), line('old')]);
  const tx = {
    purchaseInvoiceLine: { findMany, updateMany },
  } as unknown as Prisma.TransactionClient;
  return { tx, findMany, updateMany };
}

const credited = (updateMany: jest.Mock) =>
  updateMany.mock.calls.map(([args]) => [
    args.where.id,
    args.data.expected_credit.increment.toString(),
  ]);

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
});
