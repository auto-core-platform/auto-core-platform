import { describe, expect, it } from 'vitest';
import {
  previewReadyEmailOnCompletion,
  withPhoneInformed,
} from './workshop-order-ready-notice.js';

describe('previewReadyEmailOnCompletion', () => {
  const base = {
    orderStatus: 'COMPLETED',
    purpose: 'CUSTOMER_REPAIR',
    customer: {
      id: 'cust-1',
      contact_email_ok: true,
      email: 'driver@example.at',
    },
    vehicle: { make: 'VW', model: 'Golf' },
    sellerName: 'Pilot Garage',
    sellerReady: true,
    latestReadyEmailStatus: null,
  };

  it('returns will_send false when notify_customer is false', () => {
    expect(
      previewReadyEmailOnCompletion({
        ...base,
        notifyCustomer: false,
        willReachCompleted: true,
      }),
    ).toEqual({ will_send: false, notice_code: null });
  });

  it('returns will_send true with QUEUED when completion will queue email', () => {
    expect(
      previewReadyEmailOnCompletion({
        ...base,
        notifyCustomer: true,
        willReachCompleted: true,
      }),
    ).toEqual({ will_send: true, notice_code: 'QUEUED' });
  });

  it('returns will_send false when order will not reach COMPLETED', () => {
    expect(
      previewReadyEmailOnCompletion({
        ...base,
        notifyCustomer: true,
        willReachCompleted: false,
      }),
    ).toEqual({ will_send: false, notice_code: null });
  });
});

describe('withPhoneInformed (AUT-2509)', () => {
  const at = new Date('2026-12-14T13:00:00.000Z');

  it('ends the blocked hint: the notice carries the phone time', () => {
    const notice = withPhoneInformed(
      { code: 'BLOCKED_EMAIL_NOT_CONFIRMED', message: 'English fallback' },
      at,
    );
    expect(notice?.phone_informed_at).toBe('2026-12-14T13:00:00.000Z');
  });

  it('leaves the notice untouched without a phone call or when the email already goes out', () => {
    const blocked = {
      code: 'BLOCKED_EMAIL_NOT_CONFIRMED' as const,
      message: 'x',
    };
    expect(withPhoneInformed(blocked, null)).toBe(blocked);
    const queued = { code: 'QUEUED' as const, message: 'x' };
    expect(withPhoneInformed(queued, at)).toBe(queued);
    expect(withPhoneInformed(null, at)).toBeNull();
  });
});
