import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'
import { workshopKpiReportKeys } from './workshop-kpi-reports'

export type WorkshopKpiPersonReport = components['schemas']['WorkshopKpiPersonReportResponseDto']
export type WorkshopKpiPersonReportInput = components['schemas']['UpdateWorkshopKpiPersonReportDto']

const PATH = '/api/reports/workshop-kpi-person-report'

export const workshopKpiPersonReportKeys = { all: ['workshop-kpi-person-report'] as const }

export function useWorkshopKpiPersonReport(enabled = true) {
  return useQuery({
    queryKey: workshopKpiPersonReportKeys.all,
    enabled,
    queryFn: () => fetchJsonWithAuth<WorkshopKpiPersonReport>(PATH, 'Failed to load the per-person KPI setting'),
  })
}

export function useUpdateWorkshopKpiPersonReport() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKpiPersonReportKeys.all, 'update'],
    mutationFn: (body: WorkshopKpiPersonReportInput) =>
      fetchJsonWithAuth<WorkshopKpiPersonReport>(PATH, 'Failed to save the per-person KPI setting', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    onSuccess: (setting) => {
      queryClient.setQueryData(workshopKpiPersonReportKeys.all, setting)
      // Turning it off takes effect at once: cached report figures must not stay on screen.
      queryClient.removeQueries({ queryKey: workshopKpiReportKeys.all })
    },
  })
}
