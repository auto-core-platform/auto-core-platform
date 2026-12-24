export const shellDefaults: Readonly<Record<string, unknown>> = {
  '/api/agent-supervision/summary': { count: 0, expires_today_count: 0 },

  '/api/dashboard-widgets/hidden-cards': { hidden: [] },

  '/api/me/sites': [],

  '/api/saved-views': { data: [] },

  // AUT-2866: cards and lists that are not per site ask how many sites the tenant has.
  '/api/sites': [],
}
