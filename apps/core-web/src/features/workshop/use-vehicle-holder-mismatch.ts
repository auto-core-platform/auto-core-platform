import { useVehicle } from '@/api/vehicles'

/** AUT-2531: true when the vehicle has a holder and it is not the given customer (non-blocking hint only). */
export function useVehicleHolderMismatch(customerId: string | null | undefined, vehicleId: string | null | undefined): boolean {
  const vehicle = useVehicle(vehicleId ?? '')
  const holderId = vehicle.data?.customer_id
  return Boolean(customerId && holderId && holderId !== customerId)
}
