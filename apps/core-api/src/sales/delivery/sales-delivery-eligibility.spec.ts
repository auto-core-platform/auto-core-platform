import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { isHandoverOffered } from './sales-delivery-eligibility.js';

const person = {
  is_walk_in: false,
  type: 'PRIVATE',
  vat_id: null,
  address_country: 'AT',
};
const germanCompany = {
  is_walk_in: false,
  type: 'COMPANY',
  vat_id: 'DE123456789',
  address_country: 'DE',
};

const offeredOrder = {
  status: 'CONFIRMED',
  invoice_only: false,
  invoice: null,
  loaner_fee_booking: null,
  _count: { items: 1 },
  customer: { ...person, counter_collective_billing: true },
  bill_to_customer: null as object | null,
  site: { legal_entity: { country_iso: 'AT', vat_id: 'ATU12345678' } },
};

function setup(
  order: object | null = offeredOrder,
  { flag = true, downPayments = 0 } = {},
) {
  const db = {
    tenant: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ counter_collective_billing_enabled: flag }),
    },
    salesOrder: { findFirst: vi.fn().mockResolvedValue(order) },
    invoiceDownPayment: { count: vi.fn().mockResolvedValue(downPayments) },
    // The document kind of the tax case looks for parts and labor.
    salesOrderItem: { count: vi.fn().mockResolvedValue(1) },
  };
  return {
    db,
    offered: () =>
      isHandoverOffered(
        db as unknown as Prisma.TransactionClient,
        'tenant-1',
        'so-1',
      ),
  };
}

describe('isHandoverOffered (AUT-4530)', () => {
  it.each(['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'])(
    'offers the handover of a %s order',
    async (status) => {
      const { offered } = setup({ ...offeredOrder, status });
      await expect(offered()).resolves.toBe(true);
    },
  );

  it('reads nothing of the order while the platform flag is off', async () => {
    const { db, offered } = setup(offeredOrder, { flag: false });
    await expect(offered()).resolves.toBe(false);
    expect(db.salesOrder.findFirst).not.toHaveBeenCalled();
  });

  it('selects the customer setting by name, because the client omits it', async () => {
    const { db, offered } = setup();
    await offered();
    expect(
      db.salesOrder.findFirst.mock.calls[0][0].select.customer.select,
    ).toMatchObject({ counter_collective_billing: true });
  });

  it.each([
    ['a draft', { status: 'DRAFT' }],
    ['a quote', { status: 'QUOTE' }],
    ['a cancelled order', { status: 'CANCELLED' }],
    ['an order that is already handed over', { status: 'DELIVERED' }],
    ['an order with an invoice, also a draft', { invoice: { id: 'inv-1' } }],
    ['an order without lines', { _count: { items: 0 } }],
    ['the carrier of an invoice without order', { invoice_only: true }],
    ['a loaner fee order', { loaner_fee_booking: { id: 'loaner-1' } }],
    [
      'a customer without the setting',
      { customer: { ...person, counter_collective_billing: false } },
    ],
    [
      'a walk-in payer',
      {
        customer: {
          ...person,
          is_walk_in: true,
          counter_collective_billing: true,
        },
      },
    ],
    [
      'a payer with reverse charge or EU supply',
      { bill_to_customer: germanCompany },
    ],
  ])('does not offer %s', async (_name, change) => {
    const { offered } = setup({ ...offeredOrder, ...change });
    await expect(offered()).resolves.toBe(false);
  });

  it('does not offer an order with an open down payment', async () => {
    const { offered } = setup(offeredOrder, { downPayments: 1 });
    await expect(offered()).resolves.toBe(false);
  });

  it('does not offer an unknown order', async () => {
    const { offered } = setup(null);
    await expect(offered()).resolves.toBe(false);
  });
});
