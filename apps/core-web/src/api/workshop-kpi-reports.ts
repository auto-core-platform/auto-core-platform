import { cardRequestInit, type CardRequestOptions } from '@/api/card-request-timeout'
import { useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import type { components, operations } from './generated/openapi'

export type WorkshopKpiReportRow = components['schemas']['WorkshopKpiReportRowDto']
export type WorkshopKpiReport = components['schemas']['WorkshopKpiReportResponseDto']

export type WorkshopKpiReportFilters = operations['WorkshopKpiReportsController_getWorkshopKpis']['parameters']['query']

export const workshopKpiReportKeys = {
  all: ['workshop-kpi-reports'] as const,
  report: (filters: WorkshopKpiReportFilters, mechanicDetail: boolean) => [...workshopKpiReportKeys.all, filters, mechanicDetail] as const,
}

/** `mechanicDetail`: per-employee rows come from their own route (report.workshop_kpi.mechanic.read); the totals route returns none. */
export function useWorkshopKpiReport(filters: WorkshopKpiReportFilters, enabled = true, options: CardRequestOptions & { mechanicDetail?: boolean } = {}) {
  const mechanicDetail = options.mechanicDetail ?? false
  const path = mechanicDetail ? '/api/reports/workshop-kpis/mechanics' : '/api/reports/workshop-kpis'
  return useQuery({
    queryKey: workshopKpiReportKeys.report(filters, mechanicDetail),
    enabled: enabled && Boolean(filters.siteId && filters.from && filters.to),
    queryFn: async ({ signal }): Promise<WorkshopKpiReport> => {
      const params = new URLSearchParams(filters)
      const response = await fetchWithAuth(`${path}?${params}`, cardRequestInit(signal, options))
      if (!response.ok) throw new Error('Werkstatt-KPI-Bericht konnte nicht geladen werden')
      return response.json() as Promise<WorkshopKpiReport>
    },
  })
}
