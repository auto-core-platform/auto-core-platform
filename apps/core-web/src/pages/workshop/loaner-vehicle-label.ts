import type { LoanerVehicle } from '@/api/loaner-vehicles'

/** Choice label of a loaner car: plate first, so equal display names stay apart. */
export function loanerVehicleOptionLabel(vehicle: Pick<LoanerVehicle, 'displayName' | 'vehicle'>) {
  return [vehicle.vehicle?.plate, vehicle.displayName].filter(Boolean).join(' · ')
}
