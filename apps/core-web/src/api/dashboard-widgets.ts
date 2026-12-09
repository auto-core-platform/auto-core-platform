import type { components } from './generated/openapi'

export type DashboardWidgetDto = components['schemas']['DashboardWidgetDto']
export type DashboardWidgetsListResponseDto = components['schemas']['DashboardWidgetsListResponseDto']

/** Widgets belong to one user in one tenant: both are part of the cache key. */
export const dashboardWidgetStoreKeys = {
  list: (tenantId: string, userKey: string) => ['dashboard-widgets', 'list', tenantId, userKey] as const,
}
