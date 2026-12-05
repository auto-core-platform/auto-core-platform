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
