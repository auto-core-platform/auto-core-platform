import { useCallback } from 'react'
import { useDataTableUrl } from '@/hooks/use-data-table-url'
import type { VehicleKind } from '@/api/vehicles'

/** Service list default: customer vehicles only (AUT-1758). Stored in the URL as `kind`, omitted for the default. */
export const DEFAULT_VEHICLE_KIND: VehicleKind = 'customer'

export function parseVehicleKind(value: string | null): VehicleKind {
  return value === 'stock' || value === 'all' || value === 'customer' ? value : DEFAULT_VEHICLE_KIND
}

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
