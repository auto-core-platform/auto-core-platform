import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'
import { i18n } from '@/lib/i18n'

export type VehicleOrderRow = components['schemas']['VehicleOrderRowDto']
export type VehicleOrder = components['schemas']['VehicleOrderDetailDto']
export type VehicleOrderList = components['schemas']['VehicleOrderListDto']
export type CreateVehicleOrderInput = components['schemas']['CreateVehicleOrderDto']
export type UpdateVehicleOrderInput = components['schemas']['UpdateVehicleOrderDto']
export type ChangeVehicleOrderDateInput = components['schemas']['ChangeVehicleOrderDateDto']

export type VehicleOrderView = 'open' | 'overdue' | 'arrives_this_month' | 'cancelled' | 'all'
export type VehicleOrderListParams = { view: VehicleOrderView; search: string; page: number; limit: number }

const BASE = '/api/vehicle-orders'

export const vehicleOrderKeys = {
  all: ['vehicle-orders'] as const,
  lists: () => [...vehicleOrderKeys.all, 'list'] as const,
  list: (params: VehicleOrderListParams) => [...vehicleOrderKeys.lists(), params] as const,
  detail: (id: string) => [...vehicleOrderKeys.all, 'detail', id] as const,
}

const loadFailed = () => i18n.t('vehicleStock:orders.loadFailed')
const saveFailed = () => i18n.t('vehicleStock:orders.saveFailed')

export function useVehicleOrders(params: VehicleOrderListParams) {
  return useQuery({
    queryKey: vehicleOrderKeys.list(params),
    queryFn: () => {
      const query = new URLSearchParams({ view: params.view, page: String(params.page), limit: String(params.limit) })
      if (params.search) query.set('search', params.search)
      return fetchJsonWithAuth<VehicleOrderList>(`${BASE}?${query}`, loadFailed())
    },
    placeholderData: keepPreviousData,
  })
}

export function vehicleOrderDetailQueryOptions(id: string) {
  return {
    queryKey: vehicleOrderKeys.detail(id),
    queryFn: () => fetchJsonWithAuth<VehicleOrder>(`${BASE}/${id}`, loadFailed()),
  }
}

export function useVehicleOrder(id: string) {
  return useQuery({ ...vehicleOrderDetailQueryOptions(id), enabled: id !== 'new' })
}

const json = (body: object): RequestInit => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** Every write returns the whole order: the page shows it at once, the lists load again. */
function useStoreOrder() {
  const queryClient = useQueryClient()
  return (order: VehicleOrder) => {
    queryClient.setQueryData(vehicleOrderKeys.detail(order.id), order)
    void queryClient.invalidateQueries({ queryKey: vehicleOrderKeys.lists() })
  }
}

export function useCreateVehicleOrder() {
  const onSuccess = useStoreOrder()
  return useMutation({
    mutationKey: [...vehicleOrderKeys.all, 'create'],
    mutationFn: (input: CreateVehicleOrderInput) => fetchJsonWithAuth<VehicleOrder>(BASE, saveFailed(), { method: 'POST', ...json(input) }),
    onSuccess,
  })
}

export function useUpdateVehicleOrder() {
  const onSuccess = useStoreOrder()
  return useMutation({
    mutationKey: [...vehicleOrderKeys.all, 'update'],
    mutationFn: ({ id, data }: { id: string; data: UpdateVehicleOrderInput }) => fetchJsonWithAuth<VehicleOrder>(`${BASE}/${id}`, saveFailed(), { method: 'PATCH', ...json(data) }),
    onSuccess,
  })
}

export function useMarkVehicleOrderOrdered() {
  const onSuccess = useStoreOrder()
  return useMutation({
    mutationKey: [...vehicleOrderKeys.all, 'order'],
    mutationFn: (id: string) => fetchJsonWithAuth<VehicleOrder>(`${BASE}/${id}/order`, saveFailed(), { method: 'POST' }),
    onSuccess,
  })
}

export function useChangeVehicleOrderDate() {
  const onSuccess = useStoreOrder()
  return useMutation({
    mutationKey: [...vehicleOrderKeys.all, 'date'],
    mutationFn: ({ id, data }: { id: string; data: ChangeVehicleOrderDateInput }) =>
      fetchJsonWithAuth<VehicleOrder>(`${BASE}/${id}/dates`, saveFailed(), { method: 'POST', ...json(data) }),
    onSuccess,
  })
}

export function useCancelVehicleOrder() {
  const onSuccess = useStoreOrder()
  return useMutation({
    mutationKey: [...vehicleOrderKeys.all, 'cancel'],
    mutationFn: ({ id, reason }: { id: string; reason: string }) => fetchJsonWithAuth<VehicleOrder>(`${BASE}/${id}/cancel`, saveFailed(), { method: 'POST', ...json({ reason }) }),
    onSuccess,
  })
}

export function useCopyVehicleOrder() {
  const onSuccess = useStoreOrder()
  return useMutation({
    mutationKey: [...vehicleOrderKeys.all, 'copy'],
    mutationFn: (id: string) => fetchJsonWithAuth<VehicleOrder>(`${BASE}/${id}/copy`, saveFailed(), { method: 'POST' }),
    onSuccess,
  })
}
