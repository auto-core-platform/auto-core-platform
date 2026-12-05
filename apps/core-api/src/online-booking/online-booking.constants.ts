import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';

export const ONLINE_BOOKING_DISABLED_CODE = 'ONLINE_BOOKING_DISABLED';
export const ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN_CODE =
  'ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN';
export const ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND_CODE =
  'ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND';
export const ONLINE_BOOKING_SLUG_TAKEN_CODE = 'ONLINE_BOOKING_SLUG_TAKEN';

/** Same body for an unknown slug, a disabled flag and an unknown type: nothing confirms that a slug exists (ADR-0041 F2). */
export const ONLINE_BOOKING_NOT_FOUND = {
  code: 'ONLINE_BOOKING_NOT_FOUND',
  message: 'Online booking is not available here.',
} as const;

export const MAX_APPOINTMENT_TYPE_NAME_LENGTH = 80;
export const MIN_APPOINTMENT_TYPE_DURATION_MINUTES = 1;
export const MAX_APPOINTMENT_TYPE_DURATION_MINUTES = 600;

export const MAX_PUBLIC_SLUG_LENGTH = 48;
export const PUBLIC_SLUG_PATTERN = /^[a-z0-9-]{3,48}$/;

/** ADR-0041 §2 seed rows, created when the flag is first enabled. */
export const APPOINTMENT_TYPE_SEEDS = [
  { key: 'service', de: 'Service', en: 'Service', minutes: 120 },
  {
    key: 'inspection_57a',
    de: '§57a-Begutachtung',
    en: '§57a inspection',
    minutes: 60,
  },
  { key: 'tyre_change', de: 'Reifenwechsel', en: 'Tyre change', minutes: 30 },
  { key: 'diagnosis', de: 'Fehlerdiagnose', en: 'Diagnosis', minutes: 60 },
  { key: 'other', de: 'Sonstiges', en: 'Other', minutes: 60 },
] as const;

/** Named throttler for the public booking routes (per IP only, ADR-0041 §4). Limits per route are set with @Throttle. */
export const ONLINE_BOOKING_PUBLIC_IP_THROTTLER = 'online-booking-public-ip';
export const ONLINE_BOOKING_SLOTS_LIMIT_PER_HOUR = 120;
export const ONLINE_BOOKING_THROTTLE_WINDOW_MS = 60 * 60_000;

const PUBLIC_ONLINE_BOOKING_SEGMENT = /[\\/]public[\\/]online-booking[\\/]/i;

/**
 * Whether a request may be a public booking route. The test is a superset of the route (any separator spelling,
 * any letter case), so the per-IP throttler fails safe for every spelling the router accepts.
 */
export function isPublicOnlineBookingRequest(
  request: Pick<Request, 'originalUrl' | 'url'>,
): boolean {
  const target = request.originalUrl ?? request.url ?? '';
  return PUBLIC_ONLINE_BOOKING_SEGMENT.test(target.split(/[?#]/, 1)[0]);
}

export const ONLINE_BOOKING_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: ONLINE_BOOKING_PUBLIC_IP_THROTTLER,
  limit: ONLINE_BOOKING_SLOTS_LIMIT_PER_HOUR,
  ttl: ONLINE_BOOKING_THROTTLE_WINDOW_MS,
  skipIf: (context: ExecutionContext): boolean =>
    !isPublicOnlineBookingRequest(context.switchToHttp().getRequest<Request>()),
};
