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
      { bill_to_customer: customer(true) },
      true,
    ],
    [
      'only the ordering customer has the mark, not the recipient',
      { customer: customer(true), bill_to_customer: customer(false) },
      false,
    ],
    [
      'the order has the number',
      { bill_to_customer: customer(true), payer_order_number: 'PO-1' },
      false,
    ],
    ['nobody has the mark', {}, false],
  ])('%s', async (_name, order, missing) => {
    await expect(preview(order)).resolves.toMatchObject({
      orderNumberMissing: missing,
    });
  });
});
