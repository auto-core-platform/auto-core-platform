import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { requestVehicleJson, vehicleKeys } from './vehicles'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type VehicleDecommissionReason = components['schemas']['DecommissionVehicleDto']['reason']
type VehicleDeletionCheck = components['schemas']['VehicleDeletionCheckDto']

const base = (id: string) => `/api/vehicles/${encodeURIComponent(id)}`

/** What blocks deleting the vehicle; asked fresh every time the delete dialog opens. */
export function useVehicleDeletionCheck(id: string, enabled: boolean) {
  return useQuery<VehicleDeletionCheck>({
    queryKey: vehicleKeys.deletionCheck(id),
    queryFn: () => requestVehicleJson<VehicleDeletionCheck>(`${base(id)}/deletion-check`, {}, i18n.t('vehicles:lifecycle.delete.checkFailed')),
    enabled,
    gcTime: 0,
    staleTime: 0,
  })
}

export function useDecommissionVehicle(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleKeys.all, 'decommission'],
    mutationFn: (reason: VehicleDecommissionReason) =>
      requestVehicleJson(`${base(id)}/decommission`, { method: 'POST', body: JSON.stringify({ reason }) }, i18n.t('vehicles:lifecycle.decommission.failed')),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vehicleKeys.all }),
  })
}

export function useReactivateVehicle(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleKeys.all, 'reactivate'],
    mutationFn: () => requestVehicleJson(`${base(id)}/reactivate`, { method: 'POST' }, i18n.t('vehicles:lifecycle.reactivate.failed')),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vehicleKeys.all }),
  })
}

export function useDeleteVehicle(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleKeys.all, 'delete'],
    mutationFn: async () => {
      const response = await fetchWithAuth(base(id), { method: 'DELETE' })
      if (!response.ok) await throwHttpError(response, i18n.t('vehicles:lifecycle.delete.failed'))
    },
    onSuccess: () => {
      // The open page must not refetch a record that is gone.
      queryClient.removeQueries({ queryKey: vehicleKeys.detail(id) })
      void queryClient.invalidateQueries({ queryKey: [...vehicleKeys.all], predicate: (query) => !query.queryKey.includes(id) })
    },
  })
}
