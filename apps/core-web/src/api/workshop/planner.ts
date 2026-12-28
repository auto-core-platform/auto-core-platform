import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from '../client'
import type { components } from '../generated/openapi'
import { workshopKeys } from './keys'
import { WORKSHOP_API } from './request'

export type PlannerGridResponse = components['schemas']['PlannerGridResponseDto']
export type PlannerBooking = components['schemas']['PlannerBookingDto']
export type WorkshopCapacityWeek = components['schemas']['WorkshopCapacityWeekDto']
export type WorkshopCapacityBay = components['schemas']['WorkshopCapacityBayDto']
export type WorkshopCapacityMechanicCell = components['schemas']['WorkshopCapacityMechanicCellDto']
export type WorkshopCapacityCell = components['schemas']['WorkshopCapacityCellDto']
export type WorkshopCapacityOrder = components['schemas']['WorkshopCapacityOrderDto']

export async function fetchWorkshopPlanner(from: string, to: string, bayId?: string): Promise<PlannerGridResponse> {
  const params = new URLSearchParams({ from, to })
  if (bayId) params.set('bayId', bayId)
  const response = await fetchWithAuth(`${WORKSHOP_API}/planner?${params.toString()}`)
  if (!response.ok) throw new Error('Failed to fetch workshop planner')
  return response.json()
}

export function useWorkshopPlanner(from: string, to: string, bayId?: string) {
  return useQuery<PlannerGridResponse>({
    queryKey: workshopKeys.planner(from, to, bayId),
    queryFn: () => fetchWorkshopPlanner(from, to, bayId),
    enabled: Boolean(from && to),
    // An online hold expires without any event: look again while one is shown (AUT-3812).
    refetchInterval: (query) => (query.state.data?.onlineRequests?.length ? 60_000 : false),
  })
}

/**
 * Bays x days for one week; `weekStart` is any date in the week. `siteId` is a view
 * filter (the active site stays unchanged); without it the active site is shown.
 */
export function useWorkshopCapacityWeek(weekStart?: string, siteId?: string) {
  const params = new URLSearchParams()
  if (weekStart) params.set('weekStart', weekStart)
  if (siteId) params.set('siteId', siteId)
  const query = params.toString()

  return useQuery<WorkshopCapacityWeek>({
    queryKey: workshopKeys.capacity(weekStart, siteId),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/capacity${query ? `?${query}` : ''}`)
      if (!response.ok) throw new Error('Failed to fetch workshop capacity')
      return response.json()
    },
    placeholderData: keepPreviousData,
  })
}
