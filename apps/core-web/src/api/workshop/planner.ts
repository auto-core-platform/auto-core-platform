import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { fetchWithAuth } from '../client'
import type { components } from '../generated/openapi'
import { workshopKeys } from './keys'
import { WORKSHOP_API } from './request'

export type PlannerGridResponse = components['schemas']['PlannerGridResponseDto']
export type PlannerBooking = components['schemas']['PlannerBookingDto']
export type PlannerSearchResponse = components['schemas']['PlannerSearchResponseDto']
export type PlannerSearchHit = components['schemas']['PlannerSearchHitDto']
export type WorkshopCapacityWeek = components['schemas']['WorkshopCapacityWeekDto']
export type WorkshopCapacityBay = components['schemas']['WorkshopCapacityBayDto']
export type WorkshopCapacityMechanicCell = components['schemas']['WorkshopCapacityMechanicCellDto']
export type WorkshopCapacityCell = components['schemas']['WorkshopCapacityCellDto']
export type WorkshopCapacityOrder = components['schemas']['WorkshopCapacityOrderDto']

export async function fetchWorkshopPlanner(
  from: string,
  to: string,
  bayId?: string,
  allDatedUnassigned?: boolean,
  serviceAdvisor?: string,
): Promise<PlannerGridResponse> {
  const params = new URLSearchParams({ from, to })
  if (bayId) params.set('bayId', bayId)
  if (allDatedUnassigned) params.set('allDatedUnassigned', 'true')
  if (serviceAdvisor) params.set('serviceAdvisorIds', serviceAdvisor)
  const response = await fetchWithAuth(`${WORKSHOP_API}/planner?${params.toString()}`)
  if (!response.ok) throw new Error('Failed to fetch workshop planner')
  return response.json()
}

/**
 * `allDatedUnassigned`: every order without a bay with a slot in the range, not only the first 20 (AUT-4145).
 * `serviceAdvisor` (AUT-4906): an employee id, `me` or `none`; the board of the same range stays on screen meanwhile.
 */
export function useWorkshopPlanner(from: string, to: string, bayId?: string, allDatedUnassigned?: boolean, serviceAdvisor?: string) {
  return useQuery<PlannerGridResponse>({
    queryKey: workshopKeys.planner(from, to, bayId, allDatedUnassigned, serviceAdvisor),
    queryFn: () => fetchWorkshopPlanner(from, to, bayId, allDatedUnassigned, serviceAdvisor),
    enabled: Boolean(from && to),
    // Another range shows its loading state; only a changed filter keeps the board.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === from && previousQuery.queryKey[3] === to ? previous : undefined,
    // An online hold expires without any event: look again while one is shown (AUT-3812).
    refetchInterval: (query) => (query.state.data?.onlineRequests?.length ? 60_000 : false),
  })
}

async function fetchPlannerSearch(query: string, from: string, to: string): Promise<PlannerSearchResponse> {
  const params = new URLSearchParams({ q: query, from, to })
  const response = await fetchWithAuth(`${WORKSHOP_API}/planner/search?${params.toString()}`)
  if (!response.ok) throw new Error('Failed to search the workshop planner')
  return response.json()
}

/** AUT-4142: appointments matching `query`, inside and outside the shown range; needs two characters. */
export function usePlannerAppointmentSearch(query: string, from: string, to: string) {
  return useQuery<PlannerSearchResponse>({
    queryKey: workshopKeys.plannerSearch(query, from, to),
    queryFn: () => fetchPlannerSearch(query, from, to),
    enabled: query.length >= 2,
  })
}

export type IntakeDayResponse = components['schemas']['IntakeDayResponseDto']
export type IntakeDayOrder = components['schemas']['IntakeDayOrderDto']

async function fetchWorkshopIntakeDay(from: string, to: string): Promise<IntakeDayResponse> {
  const params = new URLSearchParams({ from, to })
  const response = await fetchWithAuth(`${WORKSHOP_API}/planner/intake-day?${params.toString()}`)
  if (!response.ok) throw new Error('Failed to fetch the accepted orders')
  return response.json()
}

/** AUT-3923: orders accepted within the range. */
export function useWorkshopIntakeDay(from: string, to: string) {
  return useQuery<IntakeDayResponse>({
    queryKey: workshopKeys.intakeDay(from, to),
    queryFn: () => fetchWorkshopIntakeDay(from, to),
    // Walk-ins are accepted by colleagues too; look again while the page is open.
    refetchOnMount: 'always',
    refetchInterval: 60_000,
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
