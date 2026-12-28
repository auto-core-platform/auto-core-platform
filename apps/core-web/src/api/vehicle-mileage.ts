import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import type { components } from './generated/openapi'
import { requestVehicleJson, vehicleKeys } from './vehicles'
import { workshopKeys } from './workshop/keys'

export type VehicleMileage = components['schemas']['VehicleMileageResponseDto']
export type VehicleMileageReading = components['schemas']['VehicleMileageReadingDto']
type RecordVehicleMileageDto = components['schemas']['RecordVehicleMileageDto']

const mileageUrl = (vehicleId: string) => `/api/vehicles/${encodeURIComponent(vehicleId)}/mileage`

/** Earlier readings; loaded on demand, the current one comes with the vehicle. */
export function useVehicleMileageHistory(vehicleId: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: vehicleKeys.mileage(vehicleId),
    queryFn: () =>
      requestVehicleJson<VehicleMileage>(mileageUrl(vehicleId), {}, i18n.t('vehicles:detail.mileage.loadFailed')),
  })
}

export function useRecordVehicleMileage(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleKeys.mileage(vehicleId), 'record'],
    mutationFn: (data: RecordVehicleMileageDto) =>
      requestVehicleJson<VehicleMileage>(
        mileageUrl(vehicleId),
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
        i18n.t('vehicles:detail.mileage.saveFailed'),
      ),
    // Also after a refusal: a value changed meanwhile must show before the next try.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: vehicleKeys.detail(vehicleId) })
      queryClient.invalidateQueries({ queryKey: workshopKeys.lastOdometer(vehicleId) })
    },
  })
}
