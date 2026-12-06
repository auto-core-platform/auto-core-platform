import { cardRequestSignal, type CardRequestOptions } from '@/api/card-request-timeout'
import { useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import type { components, operations } from './generated/openapi'

export type WorkshopKpiReportRow = components['schemas']['WorkshopKpiReportRowDto']
export type WorkshopKpiReport = components['schemas']['WorkshopKpiReportResponseDto']

export type WorkshopKpiReportFilters = operations['WorkshopKpiReportsController_getWorkshopKpis']['parameters']['query']

export const workshopKpiReportKeys = {
  all: ['workshop-kpi-reports'] as const,
  report: (filters: WorkshopKpiReportFilters) => [...workshopKpiReportKeys.all, filters] as const,
}

export function useWorkshopKpiReport(filters: WorkshopKpiReportFilters, enabled = true, options: CardRequestOptions = {}) {
  return useQuery({
    queryKey: workshopKpiReportKeys.report(filters),
    enabled: enabled && Boolean(filters.siteId && filters.from && filters.to),
    queryFn: async ({ signal }): Promise<WorkshopKpiReport> => {
      const params = new URLSearchParams(filters)
      const response = await fetchWithAuth(`/api/reports/workshop-kpis?${params}`, { signal: cardRequestSignal(signal, options) })
      if (!response.ok) throw new Error('Werkstatt-KPI-Bericht konnte nicht geladen werden')
      return response.json() as Promise<WorkshopKpiReport>
    },
  })
}
