import { describe, expect, it, vi, type Mock } from 'vitest';
import { InvoiceOrigin, Prisma } from '@prisma/client';
import {
  collectiveFinalizeLock,
  collectiveReversalLock,
  findDeliveryReversalBlock,
  loadReleasedDeliveries,
} from './credit-note-deliveries.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const note = {
  id: 'note-1',
  tenant_id: 'tenant-1',
  site_id: 'site-1',
  legal_entity_id: 'entity-1',
  original_invoice_id: 'invoice-1',
  billing_error: true,
  status: 'FINALIZED' as const,
  credit_number: 'GS-1',
};
const invoice = {
  id: 'invoice-1',
  tenant_id: 'tenant-1',
  origin: InvoiceOrigin.COLLECTIVE_COUNTER,
};
const ordinary = { ...invoice, origin: null };

/** One link of a line; `credited` pieces came back after billing, also counted on other invoices. */
const link = (
  number: number,
  { pieces = 4, credited = 0, elsewhere = 0, returned = 0, delivery = 1 } = {},
) => {
  const credits = (quantity: number) => ({
    invoice_item: {
      credit_note_items: quantity > 0 ? [{ quantity: d(quantity) }] : [],
    },
  });
  return {
    id: `link-${number}`,
    quantity: d(pieces),
    ...credits(credited),
    delivery_line: {
      quantity: d(pieces),
      net_amount: d('50.00'),
      tax_rate: d(20),
      returns: returned > 0 ? [{ quantity: d(returned) }] : [],
      invoice_links: [credits(credited), credits(elsewhere)],
      delivery: {
        id: `delivery-${delivery}`,
        sales_order_id: `order-${delivery}`,
      },
    },
  };
};

function fakeTx(options: {
  links?: object[];
  orders?: number;
  active?: number;
  billingErrors?: number;
  received?: number;
}) {
  const { links = [], orders = 0, active = 0, billingErrors = 0 } = options;
  const count = (value: number) => vi.fn().mockResolvedValue(value);
  const updateMany = (value: number) =>
    vi.fn().mockResolvedValue({ count: value });
  return {
    invoiceDeliveryLine: {
      findMany: vi.fn().mockResolvedValue(links),
      count: count(active),
      updateMany: updateMany(links.length),
    },
    salesOrder: { updateMany: updateMany(orders) },
    salesDelivery: { updateMany: updateMany(1) },
    creditNote: { count: count(billingErrors), updateMany: updateMany(1) },
    creditNoteItem: {
      findMany: vi.fn().mockResolvedValue([
        {
          quantity: d(1),
          original_invoice_item: { catalog_item_id: 'part-1' },
        },
      ]),
    },
    inventoryTransaction: {
      findMany: vi.fn().mockResolvedValue(
        options.received
          ? [
              {
                item_id: 'part-1',
                quantity: d(options.received),
                createdAt: new Date(),
              },
            ]
          : [],
      ),
    },
  };
}

type FakeTx = ReturnType<typeof fakeTx>;
const orderOf = (mock: Mock) => mock.mock.invocationCallOrder[0];

const release = (tx: FakeTx, billingError = true) =>
  collectiveFinalizeLock(tx as never, {
    ...note,
    status: 'DRAFT',
    billing_error: billingError,
    original_invoice: invoice,
  })!.lockDeliveries();

const restore = (tx: FakeTx, billingError = true) =>
  collectiveReversalLock(tx as never, {
    ...note,
    billing_error: billingError,
    original_invoice: invoice,
  })!.lockDeliveries();

const block = (tx: FakeTx, billingError: boolean) =>
  findDeliveryReversalBlock(
    tx as never,
    { ...note, billing_error: billingError },
    invoice,
  );

describe('locks of a credit note (AUT-4541)', () => {
  it('adds nothing for an invoice that is not a collective one', () => {
    const tx = fakeTx({}) as never;
    expect(collectiveFinalizeLock(tx, note)).toBeUndefined();
    expect(
      collectiveFinalizeLock(tx, { ...note, original_invoice: ordinary }),
    ).toBeUndefined();
    expect(
      collectiveReversalLock(tx, { ...note, original_invoice: ordinary }),
    ).toBeUndefined();
  });

  it('locks only the deliveries when returned goods are credited', async () => {
    const tx = fakeTx({});
    await release(tx, false);

    expect(tx.salesDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        lines: {
          some: { invoice_links: { some: { invoice_id: 'invoice-1' } } },
        },
      },
      data: { site_id: 'site-1' },
    });
    expect(tx.salesOrder.updateMany).not.toHaveBeenCalled();
    expect(tx.invoiceDeliveryLine.updateMany).not.toHaveBeenCalled();
    expect(tx.creditNote.updateMany).not.toHaveBeenCalled();
  });

  it('takes the credit note row when returned goods are reversed, as a stock receipt does', async () => {
    const tx = fakeTx({});
    await restore(tx, false);

    expect(orderOf(tx.salesDelivery.updateMany)).toBeLessThan(
      orderOf(tx.creditNote.updateMany),
    );
    expect(tx.creditNote.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'note-1' },
      data: { version: { increment: 0 } },
    });
  });
});

describe('release of delivery lines (AUT-4541)', () => {
  it('releases what is still open, also a free line, and keeps a line that came back (case 24)', async () => {
    const free = link(2);
    free.delivery_line.net_amount = d(0);
    const tx = fakeTx({
      links: [link(1), free, link(3, { pieces: 1, credited: 1, delivery: 3 })],
      orders: 1,
    });
    await release(tx);

    expect(tx.salesOrder.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        id: { in: ['order-1'] },
        status: 'INVOICED',
      },
      data: { status: 'DELIVERED' },
    });
    expect(tx.invoiceDeliveryLine.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: { in: ['link-1', 'link-2'] } },
      data: { released_by_credit_note_id: 'note-1' },
    });
    // Orders, then deliveries (ADR-0023).
    expect(orderOf(tx.salesOrder.updateMany)).toBeLessThan(
      orderOf(tx.salesDelivery.updateMany),
    );
  });

  it('refuses when an order changed meanwhile', async () => {
    const tx = fakeTx({
      links: [link(1), link(2, { delivery: 2 })],
      orders: 1,
    });
    await expect(release(tx)).rejects.toMatchObject({
      response: { code: 'CREDIT_NOTE_CONCURRENT' },
    });
    expect(tx.invoiceDeliveryLine.updateMany).not.toHaveBeenCalled();
  });
});

describe('reversal of a billing error (AUT-4541)', () => {
  it('gives the lines back to the old invoice', async () => {
    const tx = fakeTx({ links: [link(1, { credited: 1 })], orders: 1 });
    await restore(tx);

    expect(tx.salesOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'DELIVERED' }),
        data: { status: 'INVOICED' },
      }),
    );
    expect(tx.invoiceDeliveryLine.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: { in: ['link-1'] } },
      data: { released_by_credit_note_id: null },
    });
  });

  it('does nothing without links, so the later checks answer', async () => {
    const tx = fakeTx({});
    await restore(tx);
    expect(tx.salesOrder.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    [
      'billed again',
      { links: [link(1)], active: 1 },
      'CREDIT_NOTE_REVERSAL_DELIVERY_REBILLED',
    ],
    [
      'returned before new billing',
      { links: [link(1, { returned: 1 })] },
      'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED',
    ],
    [
      'credited on a second invoice',
      { links: [link(1, { elsewhere: 1 })] },
      'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED',
    ],
  ])('is refused when goods were %s', async (_name, state, code) => {
    const tx = fakeTx(state);
    expect(await block(tx, true)).toBe(code);
    await expect(restore(tx)).rejects.toMatchObject({ response: { code } });
    expect(tx.salesOrder.updateMany).not.toHaveBeenCalled();
  });
});

describe('reversal of a credit note for returned goods (AUT-4541)', () => {
  it('is possible while the goods are in no stock and no billing error exists', async () => {
    expect(await block(fakeTx({}), false)).toBeNull();
  });

  it('waits for the billing-error credit note first (case 28)', async () => {
    expect(await block(fakeTx({ billingErrors: 1, received: 1 }), false)).toBe(
      'CREDIT_NOTE_REVERSAL_BILLING_ERROR_EXISTS',
    );
  });

  it('is refused once the goods are in stock, but only for a collective invoice', async () => {
    const tx = fakeTx({ received: 1 });
    expect(await block(tx, false)).toBe(
      'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED',
    );
    expect(
      await findDeliveryReversalBlock(
        tx as never,
        { ...note, billing_error: false },
        ordinary,
      ),
    ).toBeNull();
  });
});

describe('released deliveries on the credit note page (AUT-4541)', () => {
  const released = (
    line: number,
    delivery: number,
    status: string,
    invoiceId?: string,
  ) => ({
    delivery_line: {
      id: `line-${line}`,
      quantity: d(4),
      net_amount: d('50.00'),
      tax_rate: d(20),
      returns: [],
      invoice_links: [
        {
          released_by_credit_note_id: 'note-1',
          invoice: { id: 'invoice-1', invoice_number: 'R-1' },
          invoice_item: { credit_note_items: [{ quantity: d(1) }] },
        },
        ...(invoiceId
          ? [
              {
                released_by_credit_note_id: null,
                invoice: { id: invoiceId, invoice_number: 'R-2' },
                invoice_item: { credit_note_items: [] },
              },
            ]
          : []),
      ],
      delivery: {
        id: `delivery-${delivery}`,
        delivery_number: `LS-${delivery}`,
        delivery_date: new Date('2026-12-03T00:00:00.000Z'),
        sales_order: {
          id: `order-${delivery}`,
          order_number: `SO-${delivery}`,
          status,
        },
        recipient_customer: {
          id: 'customer-1',
          company_name: 'Taxi Huber GmbH',
          first_name: '',
          last_name: '',
        },
      },
    },
  });

  it('adds up the lines of a delivery and names the invoice that bills it now', async () => {
    const tx = fakeTx({
      links: [
        released(1, 1, 'DELIVERED'),
        released(2, 1, 'DELIVERED'),
        released(3, 2, 'INVOICED', 'invoice-2'),
        // Came back completely: nothing is left to bill.
        released(4, 3, 'CANCELLED'),
      ],
    });

    await expect(
      loadReleasedDeliveries(tx as never, 'tenant-1', 'note-1'),
    ).resolves.toEqual([
      {
        id: 'delivery-1',
        deliveryNumber: 'LS-1',
        deliveryDate: '2026-12-03',
        salesOrderId: 'order-1',
        orderNumber: 'SO-1',
        openNet: '75.00',
        recipient: { id: 'customer-1', name: 'Taxi Huber GmbH' },
        billable: true,
        invoice: null,
      },
      expect.objectContaining({
        id: 'delivery-2',
        openNet: '37.50',
        billable: false,
        invoice: { id: 'invoice-2', invoiceNumber: 'R-2' },
      }),
    ]);
  });
});
