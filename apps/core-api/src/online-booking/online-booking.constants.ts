import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';

export const ONLINE_BOOKING_DISABLED_CODE = 'ONLINE_BOOKING_DISABLED';
export const ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN_CODE =
  'ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN';
export const ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND_CODE =
  'ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND';
export const ONLINE_BOOKING_SLUG_TAKEN_CODE = 'ONLINE_BOOKING_SLUG_TAKEN';
export const ONLINE_BOOKING_SLUG_INVALID_CODE = 'ONLINE_BOOKING_SLUG_INVALID';
export const ONLINE_BOOKING_WINDOW_EMPTY_CODE = 'ONLINE_BOOKING_WINDOW_EMPTY';
export const APPOINTMENT_TYPE_NO_MATCHING_BAY_CODE =
  'APPOINTMENT_TYPE_NO_MATCHING_BAY';

/** Same body for an unknown slug, a disabled flag and an unknown type: nothing confirms that a slug exists (ADR-0041 F2). */
export const ONLINE_BOOKING_NOT_FOUND = {
  code: 'ONLINE_BOOKING_NOT_FOUND',
  message: 'Online booking is not available here.',
} as const;

export const MAX_APPOINTMENT_TYPE_NAME_LENGTH = 80;
export const MIN_APPOINTMENT_TYPE_DURATION_MINUTES = 1;
export const MAX_APPOINTMENT_TYPE_DURATION_MINUTES = 600;

/** Bounds of the per-site booking rules (hold 2-72 h from the schema contract, AUT-2181). */
export const ONLINE_BOOKING_RULE_LIMITS = {
  minLeadHours: { min: 0, max: 720 },
  maxDaysAhead: { min: 1, max: 365 },
  dailyOnlineCap: { min: 1, max: 100 },
  onlineSharePercent: { min: 1, max: 100 },
  holdTtlHours: { min: 2, max: 72 },
} as const;

export const MAX_PRIVACY_NOTICE_URL_LENGTH = 500;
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

/** Public booking request errors (ADR-0041 §4, §8). All are client-safe and carry no tenant data. */
export const ONLINE_BOOKING_SLOT_TAKEN_CODE = 'ONLINE_BOOKING_SLOT_TAKEN';
export const ONLINE_BOOKING_DAY_FULL_CODE = 'ONLINE_BOOKING_DAY_FULL';
export const ONLINE_BOOKING_CONTACT_WORKSHOP_CODE =
  'ONLINE_BOOKING_CONTACT_WORKSHOP';
/** Staff decision on a held request (AUT-1153). */
export const ONLINE_BOOKING_REQUEST_NOT_FOUND_CODE =
  'ONLINE_BOOKING_REQUEST_NOT_FOUND';
export const ONLINE_BOOKING_REQUEST_NOT_HELD_CODE =
  'ONLINE_BOOKING_REQUEST_NOT_HELD';
/** AUT-1893: the 409 names why the request is closed: hold ran out, or a colleague accepted it. */
export const ONLINE_BOOKING_REQUEST_EXPIRED_CODE =
  'ONLINE_BOOKING_REQUEST_EXPIRED';
export const ONLINE_BOOKING_ATTACH_REQUESTER_MISMATCH_CODE =
  'ONLINE_BOOKING_ATTACH_REQUESTER_MISMATCH';
export const ONLINE_BOOKING_REQUEST_ACCEPTED_CODE =
  'ONLINE_BOOKING_REQUEST_ACCEPTED';
/** AUT-1888: rejecting with reason OTHER needs a note for the customer. */
export const ONLINE_BOOKING_REJECT_NOTE_REQUIRED_CODE =
  'ONLINE_BOOKING_REJECT_NOTE_REQUIRED';
/** AUT-1888: max length of the staff note in the rejection mail. */
export const ONLINE_BOOKING_REJECT_NOTE_MAX_LENGTH = 300;
/** Accept without `customerId` found existing customers by phone or name + plate (AUT-1880). */
export const ONLINE_BOOKING_CUSTOMER_CANDIDATES_CODE =
  'ONLINE_BOOKING_CUSTOMER_CANDIDATES';
/** Plate already belongs to another customer; accept needs an explicit vehicleId (AUT-1879). */
export const ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH_CODE =
  'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH';
export const ONLINE_BOOKING_REQUEST_EXPIRY_JOB =
  'online-booking-request-expiry';
export const ONLINE_BOOKING_REQUEST_EXPIRY_BATCH = 200;
export const ONLINE_BOOKING_REQUEST_REALTIME_TYPE = 'WORKSHOP_BOOKING_REQUEST';

/**
 * AUT-3782, ADR-0041 §9.3: the only place the retention periods are set. The daily job and the privacy notice on the
 * booking page both read it.
 */
export const ONLINE_BOOKING_RETENTION = {
  /** A request whose e-mail was never confirmed is deleted this many days after it expired. */
  unverifiedDays: 7,
  /** A decided or expired request is anonymised this many days after the decision. */
  decidedDays: 90,
} as const;
export const ONLINE_BOOKING_RETENTION_JOB = 'online-booking-request-retention';
export const ONLINE_BOOKING_RETENTION_BATCH = 200;

export const ONLINE_BOOKING_REQUEST_GONE_CODE = 'ONLINE_BOOKING_REQUEST_GONE';
export const ONLINE_BOOKING_OTP_INVALID_CODE = 'ONLINE_BOOKING_OTP_INVALID';
export const ONLINE_BOOKING_OTP_EXPIRED_CODE = 'ONLINE_BOOKING_OTP_EXPIRED';
export const ONLINE_BOOKING_OTP_RESEND_THROTTLED_CODE =
  'ONLINE_BOOKING_OTP_RESEND_THROTTLED';
export const ONLINE_BOOKING_OTP_RESEND_LIMIT_CODE =
  'ONLINE_BOOKING_OTP_RESEND_LIMIT';
export const ONLINE_BOOKING_CAPTCHA_INVALID_CODE =
  'ONLINE_BOOKING_CAPTCHA_INVALID';
export const ONLINE_BOOKING_IDEMPOTENCY_CONFLICT_CODE =
  'ONLINE_BOOKING_IDEMPOTENCY_CONFLICT';

/** ADR-0041 §4.1: an unverified request lives 15 minutes. */
export const PENDING_REQUEST_TTL_MS = 15 * 60_000;
/** ADR-0041 §4.2: the code is valid 10 minutes and may be tried 5 times per request. */
export const OTP_VALIDITY_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
/** ADR-0041 §4.1: code mails per normalised email address, platform-wide. */
export const OTP_MAILS_PER_RECIPIENT_PER_HOUR = 5;
export const OTP_MAILS_PER_RECIPIENT_PER_DAY = 10;
/** ADR-0041 §4.1: unverified requests per site (storage bound). Staff are warned before it is full. */
export const MAX_PENDING_REQUESTS_PER_SITE = 1000;
export const PENDING_REQUESTS_WARNING_THRESHOLD = 500;
/** AUT-2331: a new code at most once per 60 s and 3 times per request. */
export const OTP_RESEND_MIN_INTERVAL_MS = 60_000;
export const OTP_MAX_RESENDS = 3;
/** ADR-0041 §4.1: an ALTCHA challenge is valid 5 minutes. */
export const ALTCHA_VALIDITY_MS = 5 * 60_000;
/** ADR-0041 §6.4: per email or plate, at most two unexpired holds at a site. */
export const MAX_HOLDS_PER_PERSON = 2;

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
