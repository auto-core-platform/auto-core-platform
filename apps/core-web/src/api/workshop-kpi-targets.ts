import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'

export type WorkshopKpiTargets = components['schemas']['WorkshopKpiTargetsResponseDto']
export type WorkshopKpiTargetsInput = components['schemas']['UpdateWorkshopKpiTargetsDto']

export const workshopKpiTargetKeys = {
  all: ['workshop-kpi-targets'] as const,
  site: (siteId: string) => [...workshopKpiTargetKeys.all, siteId] as const,
}

export function useWorkshopKpiTargets(siteId: string, enabled = true) {
  return useQuery({
    queryKey: workshopKpiTargetKeys.site(siteId),
    enabled: enabled && Boolean(siteId),
    queryFn: () =>
      fetchJsonWithAuth<WorkshopKpiTargets>(
        `/api/reports/workshop-kpi-targets?${new URLSearchParams({ siteId })}`,
        'Failed to load workshop KPI targets',
      ),
  })
}

export function useUpdateWorkshopKpiTargets(siteId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKpiTargetKeys.all, 'update'],
    mutationFn: (body: WorkshopKpiTargetsInput) =>
      fetchJsonWithAuth<WorkshopKpiTargets>(
        `/api/reports/workshop-kpi-targets?${new URLSearchParams({ siteId })}`,
        'Failed to save workshop KPI targets',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      ),
    onSuccess: (targets) => queryClient.setQueryData(workshopKpiTargetKeys.site(siteId), targets),
  })
}
