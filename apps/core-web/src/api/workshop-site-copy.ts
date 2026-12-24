import { useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'
import { workshopKeys, type SaveWorkshopSettingsResponse } from './workshop'

export type CopyHolidaysFromSiteResponse = components['schemas']['CopyHolidaysFromSiteResponseDto']
export type CopySiteSetupKind = 'hours' | 'holidays'

function postCopy<T>(url: string, sourceSiteId: string) {
  return fetchJsonWithAuth<T>(url, 'Failed to copy from site', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourceSiteId }),
  })
}

/** POST /api/workshop/settings/copy-from-site: slot size and weekly hours of another site. */
export function useCopyOpeningHoursFromSite() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop-site-copy', 'opening-hours'],
    mutationFn: (sourceSiteId: string) => postCopy<SaveWorkshopSettingsResponse>('/api/workshop/settings/copy-from-site', sourceSiteId),
    onSuccess: (settings) => {
      queryClient.setQueryData(workshopKeys.settings(), settings)
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.hrLeaveAll() })
    },
  })
}

/** POST /api/workshop/holidays/copy-from-site: holidays of another site that the active site lacks. */
export function useCopyHolidaysFromSite() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop-site-copy', 'holidays'],
    mutationFn: (sourceSiteId: string) => postCopy<CopyHolidaysFromSiteResponse>('/api/workshop/holidays/copy-from-site', sourceSiteId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.holidaysAll() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.hrLeaveAll() })
    },
  })
}
