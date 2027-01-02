import { describe, expect, it } from 'vitest';
import { normalizeWorkshopOrder } from './workshop-order.helpers.js';

describe('normalizeWorkshopOrder customer phones (AUT-4905)', () => {
  const answerCustomer = (customer: object) =>
    normalizeWorkshopOrder({
      invoices: [],
      loaner_bookings: [],
      online_booking_request: null,
      customer,
    } as never).customer;

  it('answers the further numbers in one key order, the preferred one stays in phone', () => {
    expect(
      JSON.stringify(
        answerCustomer({
          phone: '0664 1234567',
          further_phones: [{ note: null, kind: 'WORK', phone: '0316 555123' }],
        }),
      ),
    ).toBe(
      '{"phone":"0664 1234567","further_phones":[{"phone":"0316 555123","kind":"WORK","note":null}]}',
    );
  });

  it('leaves the key out when the numbers were not loaded', () => {
    expect(answerCustomer({ phone: '0664 1234567' })).toEqual({
      phone: '0664 1234567',
    });
  });
});
