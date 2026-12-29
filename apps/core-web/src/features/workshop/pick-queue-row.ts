import type { useWorkshopPickList } from '@/api/workshop'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { getPickStagingProgress, type PickStagingProgress } from './pick-progress'
import { getPickNeededFrom, getPickProgress, getWorkshopCustomerDisplayName } from './pick-utils'

type PickQueueOrder = NonNullable<ReturnType<typeof useWorkshopPickList>['data']>['data'][number]

export interface WorkshopPickQueueRow {
  id: string
  orderNo: string
  priority: PickQueueOrder['priority']
  customer: string
  vehicle: string
  plate: string
  mechanic: string
  neededFrom: string | null
  stagingProgress: PickStagingProgress
  stagingLocationId: string | null
  stage: 'PLANNED' | 'RETURN' | null
  /** AUT-3875: estimate (KVA) not approved yet, or declined. */
  approval: 'WAITING' | 'DECLINED' | null
  /** The order ended (cancelled or work stopped): its box only has to be confirmed as put back. */
  boxToReturn: boolean
  pickProgress: { open: number; total: number }
}

export function toPickQueueRow(order: PickQueueOrder): WorkshopPickQueueRow {
  return {
    id: order.id,
    orderNo: order.order_number ?? order.id,
    priority: order.priority ?? null,
    customer: getWorkshopCustomerDisplayName(order),
    vehicle: `${formatVehicleLabel(order.vehicle)}`,
    plate: order.vehicle.plate ?? '',
    mechanic: order.mechanic_name ?? '',
    neededFrom: getPickNeededFrom(order),
    stagingProgress: getPickStagingProgress(order),
    stagingLocationId: order.stagingLocationId ?? null,
    stage: order.pick_stage ?? null,
    approval: order.pick_approval ?? null,
    boxToReturn: order.status === 'CANCELLED' || Boolean(order.aborted_at),
    pickProgress: getPickProgress(order),
  }
}
