import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop/keys'
import { WORKSHOP_API, parseErrorResponse } from './workshop/request'

// Entry of the workshop API: import from here. The code lives by topic in `./workshop/`, whose files never import this one.
// `export *` only for files in which every export is public; a file with a helper for its siblings is listed by name.
export * from './workshop/board'
export * from './workshop/car-away'
export * from './workshop/checklist'
export * from './workshop/documents'
export * from './workshop/keys'
export * from './workshop/normalize-order'
export * from './workshop/order-mutations'
export * from './workshop/payer-change'
export {
  fetchAllWorkshopOrders,
  fetchLatestWorkshopOrder,
  useLastKnownOdometer,
  useVehicleOpenOrders,
  usePayerProposal,
  useWorkshopOrder,
  useWorkshopOrders,
  useWorkshopOrderVatRates,
  WORKSHOP_ORDER_DETAIL_STALE_MS,
  WORKSHOP_ORDER_SEARCH_FILTER_FIELDS,
  workshopOrderDetailQueryOptions,
} from './workshop/orders'
export type { LastKnownOdometerResponse, VehicleOpenOrder } from './workshop/orders'
export * from './workshop/picking'
export * from './workshop/planner'
export * from './workshop/registration-intake'
export * from './workshop/search'
export {
  useCreateWorkshopTask,
  useDeleteWorkshopTask,
  useReplaceWorkshopTaskLineItems,
  useUpdateWorkshopTask,
} from './workshop/tasks'
export type { ReplaceWorkshopTaskLineItemPayload } from './workshop/tasks'

// Settings and holidays stay in this file: `mutation-classification.baseline.json` lists their mutations by file path,
// and `tools/check-interaction-baselines.mjs` counts a new path as a new violation. Move them once they are off the list.

export type WorkshopSettingsResponse =
  components['schemas']['WorkshopSettingsResponseDto']
export type SaveWorkshopSettingsResponse =
  components['schemas']['SaveWorkshopSettingsResponseDto']
export type UpdateWorkshopSettingsPayload =
  components['schemas']['UpdateWorkshopSettingsDto']
export type WorkshopHoliday = components['schemas']['WorkshopHolidayDto']
export type CreateWorkshopHolidayPayload =
  components['schemas']['CreateWorkshopHolidayDto']
export type UpdateWorkshopHolidayPayload =
  components['schemas']['UpdateWorkshopHolidayDto']
export type HolidayLeaveRecalc = components['schemas']['HolidayLeaveRecalcDto']
export type CreateWorkshopHolidayResponse =
  components['schemas']['CreateWorkshopHolidayResponseDto']
export type ImportWorkshopHolidaysPayload =
  components['schemas']['ImportWorkshopHolidaysDto']
export type ImportWorkshopHolidaysResponse =
  components['schemas']['ImportWorkshopHolidaysResponseDto']

type WorkshopHolidayListResponse = {
  data: WorkshopHoliday[]
}

export function useWorkshopSettings() {
  return useQuery<WorkshopSettingsResponse>({
    queryKey: workshopKeys.settings(),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/settings`)
      if (!response.ok) throw new Error('Failed to fetch workshop settings')
      return response.json()
    },
  })
}

export function useUpdateWorkshopSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: UpdateWorkshopSettingsPayload) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update workshop settings')
      }
      return response.json() as Promise<SaveWorkshopSettingsResponse>
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(workshopKeys.settings(), settings)
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      // A changed rest day re-charges vacation, so HR leave data is stale as well.
      queryClient.invalidateQueries({ queryKey: workshopKeys.hrLeaveAll() })
    },
  })
}

export function useWorkshopHolidays(from?: string, to?: string, options?: { enabled?: boolean }) {
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const query = params.toString()

  return useQuery<WorkshopHolidayListResponse>({
    queryKey: workshopKeys.holidays(from, to),
    enabled: options?.enabled ?? true,
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/holidays${query ? `?${query}` : ''}`,
      )
      if (!response.ok) throw new Error('Failed to fetch workshop holidays')
      return response.json()
    },
  })
}

/** Holiday changes re-charge vacation, so HR leave data is stale as well. */
function invalidateHolidayData(queryClient: QueryClient) {
  return () => {
    queryClient.invalidateQueries({ queryKey: workshopKeys.holidaysAll() })
    queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
    queryClient.invalidateQueries({ queryKey: workshopKeys.hrLeaveAll() })
  }
}

export function useCreateWorkshopHoliday() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateWorkshopHolidayPayload) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/holidays`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to create holiday')
      }
      return response.json() as Promise<CreateWorkshopHolidayResponse>
    },
    onSuccess: invalidateHolidayData(queryClient),
  })
}

export function useUpdateWorkshopHoliday() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string
      payload: UpdateWorkshopHolidayPayload
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/holidays/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update holiday')
      }
      return response.json() as Promise<CreateWorkshopHolidayResponse>
    },
    onSuccess: invalidateHolidayData(queryClient),
  })
}

export function useDeleteWorkshopHoliday() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/holidays/${id}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to delete holiday')
      }
      return response.json() as Promise<HolidayLeaveRecalc>
    },
    onSuccess: invalidateHolidayData(queryClient),
  })
}

export function useImportWorkshopHolidays() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: ImportWorkshopHolidaysPayload = {}) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/holidays/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to import public holidays')
      }
      return response.json() as Promise<ImportWorkshopHolidaysResponse>
    },
    onSuccess: invalidateHolidayData(queryClient),
  })
}
