import { getSessionInspectionContext } from '@/lib/i18n/inspection-wording'
import { loanerKeys } from './loaner-keys'
import { cardRequestInit, type CardRequestOptions } from '@/api/card-request-timeout'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import type { Vehicle } from './types'
import { fetchWithAuth } from './client'
import type { CursorListQueryParams } from './cursor-list'
import { readOffsetPage } from './cursor-recovery'
import { readScopedOffset, scopedOffsetKey } from './offset-scope-gate'
import { customerKeys } from './customers'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import {
  isVehicleUpdateOptimisticEligible,
} from '@/features/interaction/customer-vehicle-update-eligibility'
import { hasUtcDayChanged } from '@/lib/date-utils'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { MAX_VEHICLE_LIST_PAGE_SIZE, clampPageSize } from '@/lib/list-page-size'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { patchRecordInCache, restoreRecordFields } from '@/lib/optimistic-record-patch'
import { buildDataTableUrl } from './data-table-query'
import type { components } from './generated/openapi'
type PickerlDuePaginatedResponseDto = components['schemas']['PickerlDuePaginatedResponseDto']
export type OpenPickerlWorkshopOrder = components['schemas']['OpenPickerlOrderDto']

type CreateVehicleDto = components['schemas']['CreateVehicleDto']
type UpdateVehicleDto = components['schemas']['UpdateVehicleDto']
export type VehicleIdentityDifference = components['schemas']['VehicleIdentityDifferenceDto']
type VehiclePartiesResponse = components['schemas']['VehiclePartiesResponseDto']
export type VehiclePartyResponse = components['schemas']['VehiclePartyResponseDto']
export type VehicleOpenDueDate = components['schemas']['VehicleOpenDueDateDto']
type CreateVehiclePartyDto = components['schemas']['CreateVehiclePartyDto']

export type VehicleListApiRow = Vehicle & {
  customer?: {
    id: string
    type: 'PRIVATE' | 'COMPANY'
    first_name: string
    last_name: string
    company_name?: string
  } | null
}

type VehicleListResponse = {
  data: VehicleListApiRow[]
  meta: {
    total: number
    page: number
    pageSize: number
    pageCount: number
  }
}

/** Kind filter of the vehicle list (AUT-1758): customer vehicles, dealer stock, both, or the retired ones (AUT-3642). */
export type VehicleKind = 'customer' | 'stock' | 'all' | 'decommissioned'

export const vehicleKeys = {
  all: ['vehicles'] as const,
  lists: () => [...vehicleKeys.all, 'list'] as const,
  list: (queryParams?: DataTableQueryParams) => [...vehicleKeys.lists(), queryParams] as const,
  /** ADR-0035 infinite customer vehicle list; its own family so an offset refresh never restarts the cursor chain. */
  cursorLists: () => [...vehicleKeys.all, 'cursor'] as const,
  cursorList: (params: CursorListQueryParams) =>
    [...vehicleKeys.cursorLists(), params] as const,
  cappedCount: (filters: CursorListQueryParams) =>
    [...vehicleKeys.all, 'capped-count', filters] as const,
  detail: (id: string) => [...vehicleKeys.all, 'detail', id] as const,
  identityLookup: (vin: string) => [...vehicleKeys.all, 'identity-lookup', vin] as const,
  pickerlDue: (filters: string) => [...vehicleKeys.all, 'pickerlDue', { filters }] as const,
  pickerlDueAll: () => [...vehicleKeys.all, 'pickerlDue'] as const,
  pickerlContacts: (vehicleId: string) => [...vehicleKeys.all, 'pickerlContacts', vehicleId] as const,
  openPickerlOrder: (vehicleId: string) => [...vehicleKeys.all, vehicleId, 'openPickerlOrder'] as const,
  /** Under the detail key, so a detail refresh also refreshes the mileage. */
  mileage: (vehicleId: string) => [...vehicleKeys.all, 'detail', vehicleId, 'mileage'] as const,
  parties: (vehicleId: string) => [...vehicleKeys.all, vehicleId, 'parties'] as const,
  deletionCheck: (vehicleId: string) => [...vehicleKeys.all, vehicleId, 'deletionCheck'] as const,
}

/** Party writes and vehicle customer changes move the main contact and the customer's vehicle list. */
function invalidatePartyDependents(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
  queryClient.invalidateQueries({ queryKey: customerKeys.all })
}

export async function requestVehicleJson<T>(url: string, init: RequestInit, fallback: string): Promise<T> {
  const response = await fetchWithAuth(url, {
    ...init,
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
  })
  if (!response.ok) {
    await throwHttpError(response, fallback)
  }
  return response.json() as Promise<T>
}

export function useVehicleParties(vehicleId: string) {
  return useQuery<VehiclePartiesResponse>({
    queryKey: vehicleKeys.parties(vehicleId),
    queryFn: () =>
      requestVehicleJson<VehiclePartiesResponse>(
        `/api/vehicles/${encodeURIComponent(vehicleId)}/parties`,
        {},
        'Failed to fetch vehicle parties',
      ),
    enabled: Boolean(vehicleId),
  })
}

export function useAddVehicleParty(vehicleId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...vehicleKeys.all, 'party', 'add'],
    mutationFn: (data: CreateVehiclePartyDto) =>
      requestVehicleJson<VehiclePartyResponse>(
        `/api/vehicles/${encodeURIComponent(vehicleId)}/parties`,
        { method: 'POST', body: JSON.stringify(data) },
        'Failed to add vehicle party',
      ),
    onSuccess: () => invalidatePartyDependents(queryClient),
  })
}

export function useSetVehiclePayer() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...vehicleKeys.all, 'party', 'payer'],
    mutationFn: ({ vehicleId, customerId }: { vehicleId: string; customerId: string }) =>
      requestVehicleJson<VehiclePartyResponse>(
        `/api/vehicles/${encodeURIComponent(vehicleId)}/parties/payer`,
        { method: 'PUT', body: JSON.stringify({ customer_id: customerId }) },
        'Failed to set the vehicle payer',
      ),
    onSuccess: () => invalidatePartyDependents(queryClient),
  })
}

export function useEndVehicleParty(vehicleId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...vehicleKeys.all, 'party', 'end'],
    mutationFn: (partyId: string) =>
      requestVehicleJson<VehiclePartyResponse>(
        `/api/vehicles/${encodeURIComponent(vehicleId)}/parties/${encodeURIComponent(partyId)}`,
        { method: 'PATCH', body: JSON.stringify({}) },
        'Failed to end vehicle party',
      ),
    onSuccess: () => invalidatePartyDependents(queryClient),
  })
}

/** The API sends 204 or an empty 200 body when no order is open: that means "no open order", never an error. */
export function parseOpenPickerlOrderBody(body: string): OpenPickerlWorkshopOrder | null {
  if (body.trim() === '') return null
  return JSON.parse(body) as OpenPickerlWorkshopOrder | null
}

export function useOpenPickerlWorkshopOrder(vehicleId: string, enabled = true) {
  return useQuery<OpenPickerlWorkshopOrder | null>({
    queryKey: vehicleKeys.openPickerlOrder(vehicleId),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicles/${encodeURIComponent(vehicleId)}/pickerl-open-order`)
      if (!response.ok) throw new Error('Failed to check for an open Pickerl order')
      return parseOpenPickerlOrderBody(await response.text())
    },
    enabled: Boolean(vehicleId) && enabled,
  })
}

export function useVehicles(
  queryParams?: DataTableQueryParams,
  options?: { enabled?: boolean; offsetEpisodeKey?: string; fresh?: boolean; scopeDigest?: string; vehicleKind?: VehicleKind },
) {
  const scopeDigest = options?.scopeDigest
  return useQuery<VehicleListResponse>({
    queryKey: scopedOffsetKey([...vehicleKeys.list(queryParams), options?.vehicleKind ?? 'all'], scopeDigest),
    enabled: options?.enabled ?? true,
    ...(options?.fresh ? { staleTime: 0 } : {}),
    placeholderData: keepPreviousData,
    queryFn: () =>
      readScopedOffset(scopeDigest, () =>
        readOffsetPage(options?.offsetEpisodeKey, queryParams?.page, async () => {
          const url = buildDataTableUrl('/api/vehicles', queryParams, {
            searchFallbackFilterFields: ['make', 'model', 'vin', 'plate'],
            maxPageSize: MAX_VEHICLE_LIST_PAGE_SIZE,
            extraParams: options?.vehicleKind ? { vehicleKind: options.vehicleKind } : undefined,
          })
          const response = await fetchWithAuth(url)
          if (!response.ok) throw new Error('Failed to fetch vehicles')
          return response.json()
        }),
      ),
  })
}

export const VEHICLE_DETAIL_STALE_MS = DETAIL_PREFETCH_STALE_MS

export function vehicleDetailQueryOptions<TVehicle = Vehicle>(id: string) {
  return {
    queryKey: vehicleKeys.detail(id),
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicles/${encodeURIComponent(id)}`)
      if (!response.ok) throw new Error('Failed to fetch vehicle')
      return response.json() as Promise<TVehicle>
    },
    staleTime: VEHICLE_DETAIL_STALE_MS,
    gcTime: DETAIL_PREFETCH_GC_MS,
  }
}

/** The vehicle detail with one further page of its workshop order and invoice history. */
export async function fetchVehicleHistoryPage<TVehicle>(id: string, page: number): Promise<TVehicle> {
  const response = await fetchWithAuth(`/api/vehicles/${encodeURIComponent(id)}?historyPage=${page}`)
  if (!response.ok) throw new Error('Failed to fetch vehicle history')
  return response.json() as Promise<TVehicle>
}

export function useVehicle<TVehicle = Vehicle>(id: string, options?: { enabled?: boolean }) {
  return useQuery<TVehicle>({
    ...vehicleDetailQueryOptions<TVehicle>(id),
    enabled: !!id && (options?.enabled ?? true),
  })
}

/** Whether a vehicle data provider answers, and what it knows about a VIN that has no vehicle yet (AUT-3644). */
export function useVehicleIdentityLookup(vin: string, enabled: boolean) {
  return useQuery({
    queryKey: vehicleKeys.identityLookup(vin),
    queryFn: async () => {
      const query = vin ? `?vin=${encodeURIComponent(vin)}` : ''
      const response = await fetchWithAuth(`/api/vehicles/identity-lookup${query}`)
      if (!response.ok) await throwHttpError(response)
      return response.json() as Promise<components['schemas']['VehicleIdentityLookupResponseDto']>
    },
    enabled,
    staleTime: VEHICLE_DETAIL_STALE_MS,
  })
}

export function useCreateVehicle() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...vehicleKeys.all, 'create'],
    mutationFn: async (data: CreateVehicleDto) => {
      const response = await fetchWithAuth('/api/vehicles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) {
        // The status tells a definite refusal from a lost response (no status), which the list reports as unconfirmed.
        await throwHttpError(response, i18n.t('common:apiErrors.vehicles.createFailed'))
      }
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
    },
  })
}

export function useResolveVehicleIdentity() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...vehicleKeys.all, 'resolve-identity'],
    mutationFn: async (vehicleId: string) => {
      const response = await fetchWithAuth(`/api/vehicles/${vehicleId}/resolve-identity`, {
        method: 'POST',
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.vehicles.resolveIdentityFailed'))
      }
      return response.json() as Promise<Vehicle & { differences: VehicleIdentityDifference[] }>
    },
    onSuccess: (vehicle) => {
      queryClient.setQueryData(vehicleKeys.detail(vehicle.id), vehicle)
      queryClient.invalidateQueries({ queryKey: vehicleKeys.all })
    },
  })
}

type UpdateVehicleVariables = { id: string; data: UpdateVehicleDto }

// Descriptive fields only (see the predicate); list pages and the detail are patched together.
const updateVehicleOptimistic = optimisticMutationOptions<unknown, UpdateVehicleVariables>({
  queryKey: ({ id }) => vehicleKeys.detail(id),
  mutationKey: [...vehicleKeys.all, 'update'],
  entityId: ({ id }) => id,
  shouldOptimistic: isVehicleUpdateOptimisticEligible,
  apply: (cache, { id, data }) => patchRecordInCache(cache, id, data),
  revert: (cache, { id, data }, snapshot) => restoreRecordFields(cache, id, Object.keys(data), snapshot),
  prefixCaches: [
    {
      queryKey: () => vehicleKeys.lists(),
      apply: (cache, { id, data }) => patchRecordInCache(cache, id, data),
      revert: (cache, { id, data }, snapshot) => restoreRecordFields(cache, id, Object.keys(data), snapshot),
    },
  ],
})

export function useUpdateVehicle() {
  const queryClient = useQueryClient()

  return useMutation({
    ...updateVehicleOptimistic,
    mutationFn: async ({ id, data }: UpdateVehicleVariables) => {
      const response = await fetchWithAuth(`/api/vehicles/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.vehicles.updateFailed'))
      }
      return response.json()
    },
    onSuccess: (_data, variables) => {
      // AUT-3997: first registration and the annual rule change the sticker shown for a loaner.
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      // The helper reconciles the detail and list caches of an optimistic edit; the other projections refetch here.
      if (isVehicleUpdateOptimisticEligible(variables)) {
        queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() })
        queryClient.invalidateQueries({ queryKey: customerKeys.all })
      } else {
        invalidatePartyDependents(queryClient)
      }
    },
  })
}

/** Dashboard tiles and the list read the same counts; realtime vehicle events invalidate them when they change. */
const PICKERL_DUE_STALE_TIME_MS = 60_000

export function usePickerlDueList(queryParams: Record<string, unknown>, options: CardRequestOptions = {}) {
  const searchParams = new URLSearchParams()
  Object.entries(queryParams).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, key === 'pageSize' ? String(clampPageSize(Number(value), MAX_VEHICLE_LIST_PAGE_SIZE)) : String(value))
    }
  })

  return useQuery({
    queryKey: vehicleKeys.pickerlDue(searchParams.toString()),
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`/api/vehicles/pickerl-due?${searchParams.toString()}`, cardRequestInit(signal, options))
      if (!response.ok) {
        throw new Error('Failed to fetch pickerl due list')
      }
      return (await response.json()) as PickerlDuePaginatedResponseDto
    },
    staleTime: PICKERL_DUE_STALE_TIME_MS,
    // Vehicle events and Pickerl mutations in this tab refresh it, and each refetch recomputes the whole due list on the
    // server, so focusing the tab does not refetch. The due status depends on the current day, though: data from an
    // earlier day is refreshed when the tab is shown again, with no vehicle write needed.
    refetchOnWindowFocus: (query) => (hasUtcDayChanged(query.state.dataUpdatedAt) ? 'always' : false),
  })
}

export type PickerlHideReason = components['schemas']['PickerlHideReason']

export type HidePickerlVehicleInput = {
  vehicleId: string
  reason: PickerlHideReason
  note?: string
}

export function useHidePickerlVehicle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleKeys.all, 'pickerl-hide'],
    mutationFn: async ({ vehicleId, ...body }: HidePickerlVehicleInput) => {
      const response = await fetchWithAuth(`/api/vehicles/${vehicleId}/pickerl-hide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.vehicles.hidePickerlFailed', { context: getSessionInspectionContext() }))
      }
      return (await response.json()) as components['schemas']['PickerlHiddenDto']
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() }),
  })
}

export function useUnhidePickerlVehicle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleKeys.all, 'pickerl-unhide'],
    mutationFn: async (vehicleId: string) => {
      const response = await fetchWithAuth(`/api/vehicles/${vehicleId}/pickerl-hide`, { method: 'DELETE' })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.vehicles.unhidePickerlFailed', { context: getSessionInspectionContext() }))
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() }),
  })
}

export type RecordPickerlContactInput = {
  vehicleId: string
  channel: 'PHONE' | 'EMAIL' | 'SMS' | 'IN_PERSON' | 'POST'
  outcome?: 'REACHED' | 'NO_ANSWER' | 'APPOINTMENT_BOOKED' | 'DECLINED'
  no_consent_reason?: 'CUSTOMER_CALLED' | 'ACTIVE_ORDER' | 'MARKETING_CALL_WITHOUT_CONSENT'
  revoke_phone_consent?: boolean
  note?: string
  /** Left out keeps the open follow-up, `null` removes it (AUT-3671). */
  follow_up_on?: string | null
  grant_phone_consent?: boolean
  phone_consent_text_version?: string
  phone_consent_text_snapshot?: string
  phone_consent_text_language?: string
}

/** Contacts with the current keeper of the vehicle and the follow-up that is still open (AUT-3671). */
export function usePickerlContacts(vehicleId: string) {
  return useQuery({
    queryKey: vehicleKeys.pickerlContacts(vehicleId),
    staleTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/vehicles/${vehicleId}/pickerl-contacts`)
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.vehicles.loadPickerlContactsFailed', { context: getSessionInspectionContext() }))
      }
      return (await response.json()) as components['schemas']['PickerlContactHistoryResponseDto']
    },
  })
}

export function useRecordPickerlContact() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleKeys.all, 'pickerl-contact'],
    mutationFn: async ({ vehicleId, ...body }: RecordPickerlContactInput) => {
      const response = await fetchWithAuth(`/api/vehicles/${vehicleId}/pickerl-contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.vehicles.recordPickerlContactFailed', { context: getSessionInspectionContext() }))
      }
      return (await response.json()) as components['schemas']['PickerlContactLogResponseDto']
    },
    onSuccess: (_entry, { vehicleId }) => {
      queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() })
      queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlContacts(vehicleId) })
      queryClient.invalidateQueries({ queryKey: customerKeys.all })
    },
  })
}
