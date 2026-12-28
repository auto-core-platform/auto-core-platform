import type { VehicleKind } from '@/api/vehicles'

/** Service list default: customer vehicles only (AUT-1758). Kept free of React so the dashboard registry can use it. */
export const DEFAULT_VEHICLE_KIND: VehicleKind = 'customer'

export function parseVehicleKind(value: string | null): VehicleKind {
  return value === 'stock' || value === 'all' || value === 'customer' || value === 'decommissioned' ? value : DEFAULT_VEHICLE_KIND
}
