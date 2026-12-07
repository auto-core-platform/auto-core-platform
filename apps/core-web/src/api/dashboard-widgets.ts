import { useQuery } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'

export type DashboardWidgetDto = components['schemas']['DashboardWidgetDto']
export type DashboardWidgetsListResponseDto = components['schemas']['DashboardWidgetsListResponseDto']
export type CreateDashboardWidgetDto = components['schemas']['CreateDashboardWidgetDto']
export type ImportDashboardWidgetItemDto = components['schemas']['ImportDashboardWidgetItemDto']
export type ImportDashboardWidgetsResponseDto = components['schemas']['ImportDashboardWidgetsResponseDto']

/** Widgets belong to one user in one tenant: both are part of the cache key. */
export const dashboardWidgetStoreKeys = {
  list: (tenantId: string, userKey: string) => ['dashboard-widgets', 'list', tenantId, userKey] as const,
}

export function useDashboardWidgetsQuery(tenantId: string, userKey: string) {
  return useQuery<DashboardWidgetsListResponseDto>({
    queryKey: dashboardWidgetStoreKeys.list(tenantId, userKey),
    queryFn: () =>
      fetchJsonWithAuth<DashboardWidgetsListResponseDto>('/api/dashboard-widgets', 'Failed to load dashboard widgets'),
  })
}

export function createDashboardWidget(payload: CreateDashboardWidgetDto): Promise<DashboardWidgetDto> {
  return fetchJsonWithAuth<DashboardWidgetDto>('/api/dashboard-widgets', 'Failed to create dashboard widget', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

export function deleteDashboardWidget(id: string): Promise<void> {
  return fetchJsonWithAuth<void>(`/api/dashboard-widgets/${encodeURIComponent(id)}`, 'Failed to delete dashboard widget', {
    method: 'DELETE',
  })
}

export function importDashboardWidgets(widgets: ImportDashboardWidgetItemDto[]): Promise<ImportDashboardWidgetsResponseDto> {
  return fetchJsonWithAuth<ImportDashboardWidgetsResponseDto>(
    '/api/dashboard-widgets/import',
    'Failed to import dashboard widgets',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ widgets }),
    },
  )
}
