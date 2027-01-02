import { describe, expect, it, vi } from 'vitest';
import {
  discloseOrder,
  fetchBookingRequests,
} from './art15-booking-requests.js';
import { ERASED_BOOKING_EMAIL } from './customer-erasure-residue.js';

const customer = {
  first_name: 'Max',
  last_name: 'Muster',
  email: 'max@example.com',
  phone: null,
};

/** One request on the customer's own order `order-1`. */
async function exportRequest(
  request: Record<string, unknown>,
  otherHolders: Array<{ first_name: string; last_name: string }> = [],
) {
  const prisma = {
    customer: { findMany: vi.fn().mockResolvedValue(otherHolders) },
    workshopOrder: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce([
          { id: 'order-1', online_booking_request_id: 'request-1' },
        ])
        .mockResolvedValueOnce([]),
    },
    workshopBookingRequest: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'request-1',
          customer_name: 'Max Muster',
          email: 'max@example.com',
          email_normalized: 'max@example.com',
          phone: '+43 664 1234567',
          attached_order_id: null,
          order: { customer_id: 'cust-1' },
          ...request,
        },
      ]),
    },
  };
  return fetchBookingRequests(
    {
      prisma: prisma as never,
      tenantId: 'tenant-1',
      customerId: 'cust-1',
      siteIds: ['site-1'],
    },
    customer,
  );
}

const order = (notes: string | null, callback_phone: string | null) => ({
  notes,
  callback_phone,
});

describe('Art. 15 booking requests (AUT-4414)', () => {
  it('keeps the customer’s own request with a number the record lacks', async () => {
    const result = await exportRequest({});

    expect(result.fullIds).toEqual(['request-1']);
    expect(result.exported[0]).toMatchObject({ phone: '+43 664 1234567' });
    expect(result.withheldPhones.size).toBe(0);
  });

  it('keeps the customer’s own request on another customer’s order, and nothing of that order', async () => {
    const result = await exportRequest({ order: { customer_id: 'cust-2' } });

    expect(result.fullIds).toEqual(['request-1']);
    expect(result.exported[0]).toMatchObject({ customer_name: 'Max Muster' });
    expect(result.exported[0]).not.toHaveProperty('order');
    expect(result.withheldPhones.size).toBe(0);
  });

  it('leaves another person’s request on another customer’s order out', async () => {
    const result = await exportRequest({
      customer_name: 'Doris Anfrage',
      order: { customer_id: 'cust-2' },
    });

    expect(result.exported).toEqual([]);
    expect(result.fullIds).toEqual([]);
  });

  it.each([
    ['another name', { customer_name: 'Doris Anfrage' }],
    [
      'the same name from another address and number',
      { email_normalized: 'namesake@example.com' },
    ],
  ])('withholds the requester for %s, and says so', async (_case, request) => {
    const result = await exportRequest(request);

    expect(result.fullIds).toEqual([]);
    expect(result.exported[0]).toMatchObject({ requester_withheld: true });
    expect(result.exported[0]).not.toHaveProperty('phone');
    expect(result.withheldPhones.get('order-1')).toEqual(['06641234567']);
  });

  it('treats the number behind an anonymised request as unknown', async () => {
    const result = await exportRequest({
      customer_name: 'Anonymisiert',
      email_normalized: ERASED_BOOKING_EMAIL,
      phone: null,
    });
    const phones = result.withheldPhones.get('order-1');

    expect(phones).toEqual([null]);
    expect(
      discloseOrder(order(null, '+43 660 7777777'), customer, phones),
    ).toEqual({
      notes: null,
      callback_phone: null,
      requester_withheld: true,
    });
    expect(
      discloseOrder(
        order(null, '0660 7777777'),
        { ...customer, phone: '+43 660 7777777' },
        phones,
      ),
    ).toEqual(order(null, '0660 7777777'));
    const work = {
      ...customer,
      phone: '0664 1234567',
      further_phones: [{ phone: '+43 660 7777777', kind: 'WORK', note: null }],
    };
    expect(discloseOrder(order(null, '0660 7777777'), work, phones)).toEqual(
      order(null, '0660 7777777'),
    );
  });

  it('removes another requester from a note and keeps the text around it', () => {
    const note =
      'Online-Buchungsanfrage: Service · Angefragt von Doris Anfrage · +43 660 1 – bitte anrufen\nReifen';

    expect(discloseOrder(order(note, null), customer, undefined)).toEqual({
      notes: 'Online-Buchungsanfrage: Service – bitte anrufen\nReifen',
      callback_phone: null,
      requester_withheld: true,
    });
  });

  it('removes the whole rest of the line for a name that contains a middle dot', () => {
    const note =
      'Online-Buchungsanfrage: Service · Angefragt von Marcel·lí Puig · +43 660 1\nReifen';

    expect(discloseOrder(order(note, null), customer, undefined).notes).toBe(
      'Online-Buchungsanfrage: Service\nReifen',
    );
  });

  it('keeps a note that names the customer', () => {
    const own = order(
      'Online-Buchungsanfrage: Service · Angefragt von Max Muster · +43 664 1',
      null,
    );

    expect(discloseOrder(own, customer, undefined)).toEqual(own);
  });
});

describe('Art. 15 booking requests on a shared address (AUT-4311)', () => {
  const erika = [{ first_name: 'Erika', last_name: 'Muster' }];
  const orderless = { order: null, attached_order_id: null };

  it('leaves out an order-less request under another name', async () => {
    const result = await exportRequest(
      { ...orderless, customer_name: 'Erika Muster' },
      erika,
    );

    expect(result.exported).toEqual([]);
    expect(result.sharedAddress).toBe(true);
  });

  it('needs the phone number when a namesake uses the address', async () => {
    const result = await exportRequest(orderless, [
      { first_name: 'Max', last_name: 'Muster' },
    ]);

    expect(result.fullIds).toEqual([]);
  });

  it('keeps the customer’s own request when the names differ', async () => {
    const result = await exportRequest(orderless, erika);

    expect(result.fullIds).toEqual(['request-1']);
  });
});
