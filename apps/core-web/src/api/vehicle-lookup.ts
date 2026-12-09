import { useCustomer } from '@/api/customers'
import { useVehicles, type VehicleListApiRow } from '@/api/vehicles'
import type { components } from '@/api/generated/openapi'
import type { LookupVehicle } from '@/lib/vehicle-lookup'

type CustomerWithVehicles = components['schemas']['CustomerDetailResponseDto']

const NO_VEHICLES: VehicleListApiRow[] = []
const NO_OWNED: LookupVehicle[] = []

/** Searches the vehicle list for a VIN; the API only returns vehicles of the signed-in tenant. */
export function useVehicleLookup(search: string, enabled: boolean) {
  const term = search.trim()
  const query = useVehicles(
    { page: 1, pageSize: 50, search: term || undefined, filters: [] },
    { enabled: enabled && term !== '' },
  )
  return { vehicles: query.data?.data ?? NO_VEHICLES, isError: query.isError }
}

/** The customer's own vehicles, from the tenant-scoped customer detail (exact, not a name search). */
export function useCustomerVehicles(customerId: string | null) {
  const query = useCustomer<CustomerWithVehicles>(customerId ?? '')
  return { vehicles: (customerId ? query.data?.vehicles : undefined) ?? NO_OWNED, isError: Boolean(customerId) && query.isError }
}
