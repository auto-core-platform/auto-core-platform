import { useAccess } from '@/access/use-access'
import { canOpenVehicleStock } from '@/features/actions/action-role-predicates'

/** Whether report rows may link to the vehicle detail (`vehicle_stock.read`). */
export function useVehicleLinkAccess(): boolean {
  return canOpenVehicleStock(useAccess())
}
