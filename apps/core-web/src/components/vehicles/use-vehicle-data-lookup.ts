import { useState } from 'react'
import { useAccess } from '@/access/use-access'
import { useResolveVehicleIdentity, useVehicleIdentityLookup, type VehicleIdentityDifference } from '@/api/vehicles'
import { canResolveVehicleIdentity } from '@/features/actions/action-role-predicates'

export type VehicleDataComparison = {
  vehicleId: string
  differences: VehicleIdentityDifference[]
}

/** True only when a data provider can answer this member; without it no lookup is offered (AUT-4745). */
export function useVehicleLookupAvailable(): boolean {
  const access = useAccess()
  return useVehicleIdentityLookup('', canResolveVehicleIdentity(access)).data?.available === true
}

/** Runs the lookup and keeps what it did not write, for `VehicleDataDifferencesDialog`. */
export function useVehicleDataLookup() {
  const resolve = useResolveVehicleIdentity()
  const [comparison, setComparison] = useState<VehicleDataComparison | null>(null)

  const lookUp = async (vehicleId: string) => {
    const vehicle = await resolve.mutateAsync(vehicleId)
    if (vehicle.differences?.length) setComparison({ vehicleId, differences: vehicle.differences })
    return vehicle
  }

  return {
    lookUp,
    isPending: resolve.isPending,
    comparisonProps: { comparison, onClose: () => setComparison(null) },
  }
}
