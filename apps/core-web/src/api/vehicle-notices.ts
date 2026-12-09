import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { requestVehicleJson, vehicleKeys } from './vehicles'
import { workshopKeys } from './workshop'
import type { components } from './generated/openapi'

export type VehicleNotice = components['schemas']['VehicleNoticeResponseDto']
export type VehicleNoticesResponse = components['schemas']['VehicleNoticesResponseDto']
export type OpenVehicleNoticesResponse = components['schemas']['OpenVehicleNoticesResponseDto']
type CreateVehicleNoticeDto = components['schemas']['CreateVehicleNoticeDto']
type UpdateVehicleNoticeDto = components['schemas']['UpdateVehicleNoticeDto']
export type ResolveVehicleNoticeDto = components['schemas']['ResolveVehicleNoticeDto']

export type OpenNoticeFilters = {
  external_ref?: string
  make?: string
  search?: string
  type?: 'CAMPAIGN' | 'RECALL'
  page: number
  limit: number
}

export const vehicleNoticeKeys = {
  all: ['vehicle-notices'] as const,
  forVehicle: (vehicleId: string) => [...vehicleNoticeKeys.all, 'vehicle', vehicleId] as const,
  list: (vehicleId: string, status?: 'OPEN') => [...vehicleNoticeKeys.forVehicle(vehicleId), status ?? 'all'] as const,
  open: (filters: OpenNoticeFilters) => [...vehicleNoticeKeys.all, 'open', filters] as const,
}

const requestNotice = requestVehicleJson
const noticesUrl = (vehicleId: string) => `/api/vehicles/${encodeURIComponent(vehicleId)}/notices`

export function useVehicleNotices(vehicleId: string, status?: 'OPEN') {
  return useQuery<VehicleNoticesResponse>({
    queryKey: vehicleNoticeKeys.list(vehicleId, status),
    queryFn: () =>
      requestNotice<VehicleNoticesResponse>(
        `${noticesUrl(vehicleId)}${status ? `?status=${status}` : ''}`,
        {},
        'Failed to fetch vehicle notices',
      ),
    enabled: Boolean(vehicleId),
  })
}

export function useOpenVehicleNotices(filters: OpenNoticeFilters) {
  return useQuery<OpenVehicleNoticesResponse>({
    queryKey: vehicleNoticeKeys.open(filters),
    queryFn: () => {
      const params = new URLSearchParams({ page: String(filters.page), limit: String(filters.limit) })
      if (filters.external_ref) params.set('external_ref', filters.external_ref)
      if (filters.make) params.set('make', filters.make)
      if (filters.search) params.set('search', filters.search)
      if (filters.type) params.set('type', filters.type)
      return requestNotice<OpenVehicleNoticesResponse>(
        `/api/vehicle-notices/open?${params.toString()}`,
        {},
        'Failed to fetch open campaigns',
      )
    },
    placeholderData: keepPreviousData,
  })
}

function useNoticeMutation<TVars, TResult>(
  vehicleIdOf: string | ((variables: TVars) => string),
  key: string,
  run: (variables: TVars) => Promise<TResult>,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleNoticeKeys.all, key],
    mutationFn: run,
    onSuccess: (_result, variables) => {
      const vehicleId = typeof vehicleIdOf === 'function' ? vehicleIdOf(variables) : vehicleIdOf
      void queryClient.invalidateQueries({ queryKey: vehicleNoticeKeys.all })
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.detail(vehicleId) })
    },
  })
}

export function useCreateVehicleNotice(vehicleId: string) {
  return useNoticeMutation(vehicleId, 'create', (data: CreateVehicleNoticeDto) =>
    requestNotice<VehicleNotice>(
      noticesUrl(vehicleId),
      { method: 'POST', body: JSON.stringify(data) },
      'Failed to create vehicle notice',
    ),
  )
}

export function useUpdateVehicleNotice(vehicleId: string) {
  return useNoticeMutation(vehicleId, 'update', (input: { id: string; data: UpdateVehicleNoticeDto }) =>
    requestNotice<VehicleNotice>(
      `${noticesUrl(vehicleId)}/${encodeURIComponent(input.id)}`,
      { method: 'PATCH', body: JSON.stringify(input.data) },
      'Failed to update vehicle notice',
    ),
  )
}

export function useResolveVehicleNotice(vehicleId: string) {
  return useNoticeMutation(vehicleId, 'resolve', (input: { id: string; data: ResolveVehicleNoticeDto }) =>
    requestNotice<VehicleNotice>(
      `${noticesUrl(vehicleId)}/${encodeURIComponent(input.id)}/resolve`,
      { method: 'POST', body: JSON.stringify(input.data) },
      'Failed to resolve vehicle notice',
    ),
  )
}

/** Resolves a notice from a cross-vehicle list: the vehicle is part of the call, not of the hook. */
export function useResolveOpenNotice() {
  return useNoticeMutation(
    (input: { vehicleId: string; id: string; data: ResolveVehicleNoticeDto }) => input.vehicleId,
    'resolve-open',
    (input: { vehicleId: string; id: string; data: ResolveVehicleNoticeDto }) =>
      requestNotice<VehicleNotice>(
        `${noticesUrl(input.vehicleId)}/${encodeURIComponent(input.id)}/resolve`,
        { method: 'POST', body: JSON.stringify(input.data) },
        'Failed to resolve vehicle notice',
      ),
  )
}

/** Adds the campaign task of an open campaign or recall notice to a workshop order. */
export function addNoticeTask(orderId: string, noticeId: string) {
  return requestNotice<{ id: string }>(
    `/api/workshop/orders/${encodeURIComponent(orderId)}/notice-tasks`,
    { method: 'POST', body: JSON.stringify({ notice_id: noticeId }) },
    'Failed to add campaign task',
  )
}

export function useAddNoticeTask(vehicleId: string, orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleNoticeKeys.all, 'add-task'],
    mutationFn: (noticeId: string) => addNoticeTask(orderId, noticeId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleNoticeKeys.forVehicle(vehicleId) })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}
