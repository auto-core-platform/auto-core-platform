export const hrDefaults: Readonly<Record<string, unknown>> = {
  // AUT-4906: the service advisor filter of the order list and the planner, and the field on the order page.
  '/api/employees': { data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } },

  // AUT-3022: correction requests load with the time clock (punch sheet, queue head, /hr/clock).
  '/api/hr/attendance-requests': [],

  '/api/hr/leave/pending': [],

  // AUT-3022, see `/api/hr/attendance-requests`.
  '/api/hr/me/attendance': [],

  // AUT-3022, see `/api/hr/attendance-requests`.
  '/api/hr/me/attendance-requests': [],
}
