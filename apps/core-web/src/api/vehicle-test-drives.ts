import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type VehicleTestDrive = components['schemas']['VehicleTestDriveDto']
export type VehicleTestDriveProtocol = components['schemas']['VehicleTestDriveProtocolDto']
export type CreateVehicleTestDriveInput = components['schemas']['CreateVehicleTestDriveDto']

const keys = {
  list: (vehicleId: string) => ['vehicle-test-drives', 'list', vehicleId] as const,
  protocol: (id: string) => ['vehicle-test-drives', 'protocol', id] as const,
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetchWithAuth(url)
  if (!response.ok) await throwHttpError(response)
  return response.json()
}

export function useVehicleTestDrives(vehicleId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.list(vehicleId),
    queryFn: () => getJson<{ data: VehicleTestDrive[] }>(`/api/vehicle-stock/${vehicleId}/test-drives`),
    enabled,
  })
}

export function useVehicleTestDriveProtocol(id: string) {
  return useQuery({
    queryKey: keys.protocol(id),
    queryFn: () => getJson<VehicleTestDriveProtocol>(`/api/vehicle-stock/test-drives/${id}`),
    enabled: !!id,
  })
}

export function useCreateVehicleTestDrive(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['vehicle-stock', 'test-drive', 'create'],
    mutationFn: async (input: CreateVehicleTestDriveInput): Promise<VehicleTestDrive> => {
      const response = await fetchWithAuth(`/api/vehicle-stock/${vehicleId}/test-drives`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      if (!response.ok) await throwHttpError(response)
      return response.json()
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.list(vehicleId) }),
  })
}
