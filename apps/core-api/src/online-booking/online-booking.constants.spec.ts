import { describe, expect, it } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import {
  ONLINE_BOOKING_THROTTLER_OPTIONS,
  isPublicOnlineBookingRequest,
} from './online-booking.constants.js';

describe('public online booking throttler', () => {
  it.each([
    '/api/public/online-booking/my-shop/slots?x=1',
    '/API/Public/Online-Booking/my-shop/slots',
    '/api\\public\\online-booking\\my-shop\\slots',
  ])('matches %s', (url) => {
    expect(isPublicOnlineBookingRequest({ originalUrl: url, url })).toBe(true);
  });

  it.each([
    '/api/online-booking/settings',
    '/api/online-booking/appointment-types?next=/public/online-booking/x/',
  ])('does not match the staff route %s', (url) => {
    expect(isPublicOnlineBookingRequest({ originalUrl: url, url })).toBe(false);
  });

  it('limits to 120 requests per hour and skips other routes', () => {
    const context = (url: string) =>
      ({
        switchToHttp: () => ({ getRequest: () => ({ originalUrl: url }) }),
      }) as unknown as ExecutionContext;
    expect(ONLINE_BOOKING_THROTTLER_OPTIONS.limit).toBe(120);
    expect(ONLINE_BOOKING_THROTTLER_OPTIONS.ttl).toBe(3_600_000);
    const skipIf = ONLINE_BOOKING_THROTTLER_OPTIONS.skipIf!;
    expect(skipIf(context('/api/public/online-booking/s/slots'))).toBe(false);
    expect(skipIf(context('/api/workshop/orders'))).toBe(true);
  });
});
