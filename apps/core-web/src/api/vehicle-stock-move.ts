import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'
import { vehicleStockKeys } from './vehicle-stock'
import { vehicleKeys } from './vehicles'

export type VehicleMoveTargets = components['schemas']['VehicleMoveTargetsDto']
export type MoveVehicleSiteInput = components['schemas']['MoveVehicleSiteDto']

export function useVehicleMoveTargets(vehicleId: string, enabled: boolean) {
  return useQuery<VehicleMoveTargets>({
    queryKey: vehicleStockKeys.moveTargets(vehicleId),
    enabled,
    queryFn: () =>
      fetchJsonWithAuth<VehicleMoveTargets>(`/api/vehicle-stock/${vehicleId}/move-targets`, 'Failed to load sites'),
  })
}

export function useMoveVehicleSite(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'move-site'],
    mutationFn: (input: MoveVehicleSiteInput) =>
      fetchJsonWithAuth<unknown>(`/api/vehicle-stock/${vehicleId}/move-site`, 'Failed to move vehicle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all }),
        queryClient.invalidateQueries({ queryKey: vehicleKeys.all }),
      ]),
  })
}
