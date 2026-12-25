export const hrDefaults: Readonly<Record<string, unknown>> = {
  // AUT-3022: correction requests load with the time clock (punch sheet, queue head, /hr/clock).
  '/api/hr/attendance-requests': [],

  '/api/hr/leave/pending': [],

  // AUT-3022, see `/api/hr/attendance-requests`.
  '/api/hr/me/attendance': [],

  // AUT-3022, see `/api/hr/attendance-requests`.
  '/api/hr/me/attendance-requests': [],
}
