import { describe, expect, it, vi, type Mock } from 'vitest';
import { Prisma } from '@prisma/client';

import { missingQuantity } from './purchase-billed-goods.helpers.js';
import { releaseSettledGoods } from './purchase-billed-goods.release.js';

const d = (value: number) => new Prisma.Decimal(value);

/** A posted bill of 10 with 6 received and a complaint over the other 4 (48.00 expected). */
function bill(credit: number, state: { released?: number } = {}) {
  const line = {
    id: 'line',
    purchase_order_item_id: 'item',
    complaint_quantity: d(4),
    cancelled_quantity: d(0),
    released_quantity: d(state.released ?? 0),
    expected_credit: d(48),
  };
  const lineUpdate = vi.fn().mockResolvedValue({ count: 1 });
  const orderItemUpdate = vi.fn().mockResolvedValue({ count: 1 });
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    purchaseInvoiceLine: {
      findMany: vi.fn().mockResolvedValue([line]),
      updateMany: lineUpdate,
    },
    purchaseOrderItem: { updateMany: orderItemUpdate },
    purchaseInvoice: {
      findFirstOrThrow: vi.fn().mockResolvedValue({
        id: 'bill',
        lines: [line],
        vendorCreditNotes: credit ? [{ total_amount: d(credit) }] : [],
        payments: [],
      }),
    },
  } as unknown as Prisma.TransactionClient;
  return { tx, lineUpdate, orderItemUpdate };
}

const released = (update: Mock) =>
  update.mock.calls.map(([args]) => args.data.released_quantity.toString());

describe('complained goods after the supplier credit (AUT-4594)', () => {
  it('gives the pieces back to the order line once the credit covers the complaint', async () => {
    const { tx, lineUpdate, orderItemUpdate } = bill(48);

    await releaseSettledGoods(tx, 't', 'bill');

    expect(released(lineUpdate)).toEqual(['4']);
    expect(
      orderItemUpdate.mock.calls[0][0].data.quantity_invoiced.decrement.toString(),
    ).toBe('4');
  });

  it('keeps them billed while the credit covers only a part', async () => {
    const { tx, orderItemUpdate } = bill(20);

    await releaseSettledGoods(tx, 't', 'bill');

    expect(orderItemUpdate).not.toHaveBeenCalled();
  });

  it('takes them again when the offset is cancelled', async () => {
    const { tx, orderItemUpdate } = bill(0, { released: 4 });

    await releaseSettledGoods(tx, 't', 'bill', { reopen: true });

    expect(
      orderItemUpdate.mock.calls[0][0].data.quantity_invoiced.decrement.toString(),
    ).toBe('-4');
  });

  it('no longer marks released pieces as missing', () => {
    const line = {
      shortage_quantity: d(4),
      released_quantity: d(4),
      purchase_order_item: {
        quantity_received: d(6),
        purchase_invoice_lines: [{ quantity: d(10), released_quantity: d(4) }],
      },
    };

    expect(missingQuantity(line).toString()).toBe('0');
  });
});
