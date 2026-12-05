export const ONLINE_BOOKING_DISABLED_CODE = 'ONLINE_BOOKING_DISABLED';
export const ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN_CODE =
  'ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN';
export const ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND_CODE =
  'ONLINE_BOOKING_APPOINTMENT_TYPE_NOT_FOUND';
export const ONLINE_BOOKING_SLUG_TAKEN_CODE = 'ONLINE_BOOKING_SLUG_TAKEN';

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

/** Public booking request errors (ADR-0041 §4, §8). All are client-safe and carry no tenant data. */
export const ONLINE_BOOKING_SLOT_TAKEN_CODE = 'ONLINE_BOOKING_SLOT_TAKEN';
export const ONLINE_BOOKING_CONTACT_WORKSHOP_CODE =
  'ONLINE_BOOKING_CONTACT_WORKSHOP';
export const ONLINE_BOOKING_REQUEST_GONE_CODE = 'ONLINE_BOOKING_REQUEST_GONE';
export const ONLINE_BOOKING_OTP_INVALID_CODE = 'ONLINE_BOOKING_OTP_INVALID';
export const ONLINE_BOOKING_OTP_EXPIRED_CODE = 'ONLINE_BOOKING_OTP_EXPIRED';
export const ONLINE_BOOKING_CAPTCHA_INVALID_CODE =
  'ONLINE_BOOKING_CAPTCHA_INVALID';
export const ONLINE_BOOKING_IDEMPOTENCY_CONFLICT_CODE =
  'ONLINE_BOOKING_IDEMPOTENCY_CONFLICT';

/** Named per-IP throttler of the public booking routes. Limits per route are set with @Throttle. */
export const ONLINE_BOOKING_IP_THROTTLER = 'online-booking-ip';

/** ADR-0041 §4.1: an unverified request lives 15 minutes. */
export const PENDING_REQUEST_TTL_MS = 15 * 60_000;
/** ADR-0041 §4.2: the code is valid 10 minutes and may be tried 5 times per request. */
export const OTP_VALIDITY_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
/** ADR-0041 §4.1: an ALTCHA challenge is valid 5 minutes. */
export const ALTCHA_VALIDITY_MS = 5 * 60_000;
/** ADR-0041 §6.4: per email or plate, at most two unexpired holds at a site. */
export const MAX_HOLDS_PER_PERSON = 2;

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
