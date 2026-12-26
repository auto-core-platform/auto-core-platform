import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vehicleStockKeys } from './vehicle-stock'

export type VehicleNovaStatus = components['schemas']['VehicleNovaStatusDto']
export type VehicleNovaEntry = components['schemas']['VehicleNovaEntryDto']
export type RecordVehicleNovaStatus = components['schemas']['RecordVehicleNovaStatusDto']

/** Under the vehicle-stock root, so receiving or reversing a purchase refreshes it too. */
export const vehicleNovaStatusKey = (vehicleId: string) => [...vehicleStockKeys.all, 'nova-status', vehicleId] as const

const base = (vehicleId: string) => `/api/vehicle-stock/${vehicleId}/nova-status`

export function useVehicleNovaStatus(vehicleId: string, enabled = true) {
  return useQuery({
    queryKey: vehicleNovaStatusKey(vehicleId),
    enabled: enabled && Boolean(vehicleId),
    queryFn: async () => {
      const res = await fetchWithAuth(base(vehicleId))
      if (!res.ok) await throwHttpError(res, i18n.t('vehicleStock:nova.loadFailed'))
      return res.json() as Promise<VehicleNovaStatus>
    },
  })
}

export function useRecordVehicleNovaStatus(vehicleId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'nova-status', 'record', vehicleId],
    mutationFn: async ({ values, file }: { values: RecordVehicleNovaStatus; file: File | null }) => {
      const form = new FormData()
      for (const [key, value] of Object.entries(values)) {
        if (value !== undefined) form.append(key, String(value))
      }
      if (file) form.append('file', file, file.name)
      const res = await fetchWithAuth(base(vehicleId), { method: 'POST', body: form })
      if (!res.ok) await throwHttpError(res, i18n.t('vehicleStock:nova.saveFailed'))
      return res.json() as Promise<VehicleNovaStatus>
    },
    onSuccess: (status) => queryClient.setQueryData(vehicleNovaStatusKey(vehicleId), status),
  })
}

export async function fetchVehicleNovaDocument(vehicleId: string, entryId: string): Promise<Blob> {
  const res = await fetchWithAuth(`${base(vehicleId)}/${entryId}/document`, { cache: 'no-store' })
  if (!res.ok) await throwHttpError(res, i18n.t('vehicleStock:nova.loadFailed'))
  return res.blob()
}
