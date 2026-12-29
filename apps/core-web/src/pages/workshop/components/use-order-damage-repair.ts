import { useLoanerFleet, useLoanerVehicleDamages } from '@/api/loaner-vehicles'
import type { WorkshopOrder } from '@/api/types'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'

/** AUT-3996: the unrepaired damages of a finished damage order on a loaner car, else null. */
export function useOrderDamageRepair(order: WorkshopOrder | undefined) {
  const access = useAccess()
  const finished = order?.status === 'COMPLETED' || order?.status === 'INVOICED'
  const asked = finished && can(access, 'loaner.vehicle.update')
  const fleet = useLoanerFleet({ includeInactive: true }, { enabled: asked })
  const loanerVehicleId = asked ? fleet.data?.data.find((entry) => entry.vehicleId === order?.vehicle.id)?.id : undefined
  const damages = useLoanerVehicleDamages(loanerVehicleId)
  const open = loanerVehicleId ? (damages.data?.data ?? []).filter((damage) => damage.repairOrderId === order?.id) : []
  return order && loanerVehicleId && open.length > 0 ? { id: order.id, loanerVehicleId, damages: open } : null
}

export type OrderDamageRepair = NonNullable<ReturnType<typeof useOrderDamageRepair>>
