import { describe, expect, it } from 'vitest';
import { normalizeWorkshopOrder } from './workshop-order.helpers.js';

describe('normalizeWorkshopOrder intake snapshot (AUT-3915)', () => {
  it.each([
    [{ order: { payer_approval_document_key: 'key' } }, true],
    [null, false],
  ])('answers the offer and keeps %j on the server', (snapshot, offered) => {
    const answer = normalizeWorkshopOrder({
      invoices: [],
      loaner_bookings: [],
      online_booking_request: null,
      intake_snapshot: snapshot,
    } as never);

    expect(answer).not.toHaveProperty('intake_snapshot');
    expect(answer.intakeUndoOffered).toBe(offered);
  });
});
