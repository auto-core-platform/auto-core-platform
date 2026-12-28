import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { VEHICLE_NOTICES_QUERY_ROOT } from './vehicle-notice-query-root'
import { requestVehicleJson, vehicleKeys } from './vehicles'
import { workshopKeys } from './workshop'
import type { components } from './generated/openapi'

export type VehicleNotice = components['schemas']['VehicleNoticeResponseDto']
export type VehicleNoticesResponse = components['schemas']['VehicleNoticesResponseDto']
export type OpenVehicleNoticesResponse = components['schemas']['OpenVehicleNoticesResponseDto']
export type OpenNoticeMakeOption = components['schemas']['OpenVehicleNoticeMakeDto']
type CreateVehicleNoticeDto = components['schemas']['CreateVehicleNoticeDto']
type CreateVehicleCampaignDto = components['schemas']['CreateVehicleCampaignDto']
type UpdateVehicleNoticeDto = components['schemas']['UpdateVehicleNoticeDto']
export type ResolveVehicleNoticeDto = components['schemas']['ResolveVehicleNoticeDto']

export type OpenNoticeState = 'OPEN' | 'PLANNED' | 'DONE' | 'DISMISSED'
export type OpenNoticeOwnership = 'CUSTOMER' | 'STOCK'
export type OpenNoticeContact = 'NOT_CONTACTED' | 'RESUBMISSION_DUE'
export type OpenNoticeAction = OpenVehicleNoticesResponse['actions'][number]

export type OpenNoticeFilters = {
  external_ref?: string
  action_ref?: string
  state?: OpenNoticeState
  make?: string
  ownership?: OpenNoticeOwnership
  search?: string
  type?: 'CAMPAIGN' | 'RECALL'
  contact?: OpenNoticeContact
  page: number
  limit: number
}

export const vehicleNoticeKeys = {
  all: VEHICLE_NOTICES_QUERY_ROOT,
  forVehicle: (vehicleId: string) => [...vehicleNoticeKeys.all, 'vehicle', vehicleId] as const,
  list: (vehicleId: string, status?: 'OPEN') => [...vehicleNoticeKeys.forVehicle(vehicleId), status ?? 'all'] as const,
  open: (filters: OpenNoticeFilters) => [...vehicleNoticeKeys.all, 'open', filters] as const,
  openMakes: () => [...vehicleNoticeKeys.all, 'open-makes'] as const,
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
      if (filters.action_ref) params.set('action_ref', filters.action_ref)
      if (filters.state) params.set('state', filters.state)
      if (filters.ownership) params.set('ownership', filters.ownership)
      if (filters.search) params.set('search', filters.search)
      if (filters.type) params.set('type', filters.type)
      if (filters.contact) params.set('contact', filters.contact)
      return requestNotice<OpenVehicleNoticesResponse>(
        `/api/vehicle-notices/open?${params.toString()}`,
        {},
        'Failed to fetch open campaigns',
      )
    },
    placeholderData: keepPreviousData,
  })
}

export function useOpenNoticeMakes() {
  return useQuery<OpenNoticeMakeOption[]>({
    queryKey: vehicleNoticeKeys.openMakes(),
    queryFn: async () =>
      (
        await requestNotice<{ data: OpenNoticeMakeOption[] }>(
          '/api/vehicle-notices/open/makes',
          {},
          'Failed to fetch open campaign makes',
        )
      ).data,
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

export function useCreateVehicleCampaign(vehicleId: string) {
  return useNoticeMutation(vehicleId, 'create-campaign', (data: CreateVehicleCampaignDto) =>
    requestNotice<VehicleNotice>(
      `/api/vehicles/${encodeURIComponent(vehicleId)}/campaigns`,
      { method: 'POST', body: JSON.stringify(data) },
      'Failed to create vehicle campaign',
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

export type NoticeTaskTarget = { noticeId: string; orderId: string }
export type NoticeTaskBatchResult = { added: string[]; failed: { noticeId: string; error: unknown }[] }

/** Adds the campaign tasks of several open notices to the open order of their vehicle, one after the other. */
export function useAddNoticeTasks() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleNoticeKeys.all, 'add-tasks'],
    mutationFn: async (targets: NoticeTaskTarget[]): Promise<NoticeTaskBatchResult> => {
      const result: NoticeTaskBatchResult = { added: [], failed: [] }
      for (const { noticeId, orderId } of targets) {
        try {
          await requestNotice<{ id: string }>(
            `/api/workshop/orders/${encodeURIComponent(orderId)}/notice-tasks`,
            { method: 'POST', body: JSON.stringify({ notice_id: noticeId }) },
            'Failed to add campaign task',
          )
          result.added.push(noticeId)
        } catch (error: unknown) {
          result.failed.push({ noticeId, error })
        }
      }
      return result
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: vehicleNoticeKeys.all })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}
