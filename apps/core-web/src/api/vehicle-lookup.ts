import { useVehicles, type VehicleListApiRow } from '@/api/vehicles'

const NO_VEHICLES: VehicleListApiRow[] = []

/** Searches the vehicle list; the API only returns vehicles of the signed-in tenant. */
export function useVehicleLookup(search: string, enabled: boolean) {
  const term = search.trim()
  const query = useVehicles(
    { page: 1, pageSize: 50, search: term || undefined, filters: [] },
    { enabled: enabled && term !== '' },
  )
  return {
    vehicles: query.data?.data ?? NO_VEHICLES,
    isError: query.isError,
    isLoading: query.isLoading && enabled && term !== '',
  }
}
