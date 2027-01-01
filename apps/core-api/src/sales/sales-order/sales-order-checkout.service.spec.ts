import { describe, expect, it, jest } from '@jest/globals';
import { SalesOrderCheckoutService } from './sales-order-checkout.service.js';

const customer = (requires: boolean) => ({
  id: requires ? 'company-1' : 'private-1',
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: null,
  block_level: 'NONE',
  requires_order_number: requires,
});

function preview(overrides: object) {
  const service = new SalesOrderCheckoutService(
    {
      salesOrder: {
        findFirst: jest.fn(async () => ({
          status: 'CONFIRMED',
          site_id: 'site-1',
          payer_order_number: null,
          customer_id: 'private-1',
          bill_to_customer_id: null,
          items: [],
          loaner_fee_booking: null,
          customer: customer(false),
          bill_to_customer: null,
          site: { legal_entity: { rksv_mode: 'NOT_REQUIRED' } },
          invoice: null,
          ...overrides,
        })),
      },
      invoiceDownPayment: { findMany: jest.fn(async () => []) },
    } as never,
    { getTenantId: async () => 'tenant-1' } as never,
    { listAuthorizedSiteIds: async () => ['site-1'] } as never,
    {} as never,
  );
  return service.preview('order-1');
}

describe('orderNumberMissing of the checkout preview (AUT-4910)', () => {
  it.each([
    [
      'the company that gets the bill has the mark, not the person ordering',
      { bill_to_customer: customer(true), bill_to_customer_id: 'company-1' },
      true,
    ],
    [
      'only the ordering customer has the mark, not the recipient',
      {
        customer: customer(true),
        customer_id: 'company-1',
        bill_to_customer: customer(false),
        bill_to_customer_id: 'private-1',
      },
      false,
    ],
    [
      'the order has the number',
      {
        bill_to_customer: customer(true),
        bill_to_customer_id: 'company-1',
        payer_order_number: 'PO-1',
      },
      false,
    ],
    [
      'a walk-in customer is asked nothing',
      { customer: { ...customer(false), is_walk_in: true } },
      false,
    ],
    [
      'a walk-in order billed to a company with the mark asks for a number',
      {
        customer: { ...customer(false), is_walk_in: true },
        bill_to_customer: customer(true),
        bill_to_customer_id: 'company-1',
      },
      true,
    ],
    [
      'the draft invoice goes to somebody else, so the number of the order does not count',
      {
        customer: customer(true),
        customer_id: 'company-1',
        payer_order_number: 'PO-1',
        invoice: {
          id: 'inv-1',
          status: 'DRAFT',
          invoice_number: null,
          customer: { ...customer(true), id: 'company-2' },
        },
      },
      true,
    ],
    ['nobody has the mark', {}, false],
  ])('%s', async (_name, order, missing) => {
    await expect(preview(order)).resolves.toMatchObject({
      orderNumberMissing: missing,
    });
  });
});
