import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { requestVehicleJson, vehicleKeys } from '@/api/vehicles'

type OldPayersResponse = components['schemas']['VehicleOldPayersResponseDto']
export type VehicleOldPayer = components['schemas']['VehicleOldPayerDto']

const oldPayersKey = [...vehicleKeys.all, 'old-payers'] as const

export function useOldPayers() {
  return useQuery({
    queryKey: oldPayersKey,
    queryFn: () => requestVehicleJson<OldPayersResponse>('/api/vehicle-old-payers', {}, 'Failed to fetch old payers'),
  })
}

export function useEndOldPayers() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...oldPayersKey, 'end'],
    mutationFn: (partyIds: string[]) =>
      requestVehicleJson<{ ended: number }>(
        '/api/vehicle-old-payers/end',
        { method: 'POST', body: JSON.stringify({ party_ids: partyIds }) },
        'Failed to end old payers',
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vehicleKeys.all }),
  })
}
