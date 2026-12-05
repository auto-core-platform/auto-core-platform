import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';
import { ONLINE_BOOKING_IP_THROTTLER } from './online-booking.constants.js';

const PUBLIC_BOOKING_SEGMENT = /[\\/]public[\\/]online-booking[\\/]/i;

/**
 * Whether a request may be a public booking route. The test is a superset of the route (any separator, any letter
 * case), so the per-IP throttler fails safe for every spelling of the target that the router accepts.
 */
export function isPublicOnlineBookingRequest(
  request: Pick<Request, 'originalUrl' | 'url'>,
): boolean {
  const target = request.originalUrl ?? request.url ?? '';
  return PUBLIC_BOOKING_SEGMENT.test(target.split(/[?#]/, 1)[0]);
}

/** Per IP, before the slug is resolved, so known and unknown slugs answer alike (ADR-0041 §4). */
export const ONLINE_BOOKING_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: ONLINE_BOOKING_IP_THROTTLER,
  limit: 120,
  ttl: 3_600_000,
  skipIf: (context: ExecutionContext): boolean =>
    !isPublicOnlineBookingRequest(context.switchToHttp().getRequest<Request>()),
};
