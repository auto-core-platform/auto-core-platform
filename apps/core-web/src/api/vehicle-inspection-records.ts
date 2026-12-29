import { loanerKeys } from './loaner-keys'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { vehicleKeys } from './vehicles'

export type VehicleInspectionRecord =
  components['schemas']['VehicleInspectionRecordResponseDto']
export type CreateVehicleInspectionRecordDto =
  components['schemas']['CreateVehicleInspectionRecordDto']

export const vehicleInspectionKeys = {
  all: (vehicleId: string) => ['vehicle-inspection-records', vehicleId] as const,
}

export function useVehicleInspectionRecords(vehicleId: string, enabled = true) {
  return useQuery<VehicleInspectionRecord[]>({
    queryKey: vehicleInspectionKeys.all(vehicleId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/vehicles/${vehicleId}/inspection-records`,
      )
      if (!response.ok) {
        throw new Error('Failed to load inspection records')
      }
      return response.json()
    },
    enabled: Boolean(vehicleId) && enabled,
  })
}

export function useCreateVehicleInspectionRecord(vehicleId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: [...vehicleInspectionKeys.all(vehicleId), 'create'],
    mutationFn: async (data: CreateVehicleInspectionRecordDto) => {
      const response = await fetchWithAuth(
        `/api/vehicles/${vehicleId}/inspection-records`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
      )
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.vehicles.recordPickerlFailed'))
      }
      return response.json() as Promise<VehicleInspectionRecord>
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: vehicleInspectionKeys.all(vehicleId),
      })
      queryClient.invalidateQueries({ queryKey: vehicleKeys.detail(vehicleId) })
      queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() })
      // AUT-3997: loaner bookings and the fleet show the sticker of the car.
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
    },
  })
}
