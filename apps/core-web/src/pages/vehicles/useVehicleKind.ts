import { useCallback } from 'react'
import { useDataTableUrl } from '@/hooks/use-data-table-url'
import type { VehicleKind } from '@/api/vehicles'
import { DEFAULT_VEHICLE_KIND, parseVehicleKind } from '@/lib/vehicle-kind'

export function useVehicleKind() {
  const { searchParams, updateSearch } = useDataTableUrl()
  const kind = parseVehicleKind(searchParams.get('kind'))

  const setKind = useCallback(
    (next: VehicleKind) => {
      updateSearch((current) => {
        const params = new URLSearchParams(current)
        if (next === DEFAULT_VEHICLE_KIND) params.delete('kind')
        else params.set('kind', next)
        // A new kind starts on the first page.
        params.delete('page')
        return { next: params, replace: false }
      })
    },
    [updateSearch],
  )

  return { kind, setKind }
}
