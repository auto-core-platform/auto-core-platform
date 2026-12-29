import type { WorkshopPickListRow } from '@/api/workshop/picking'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { i18n } from '@/lib/i18n'
import type { PickStagingProgress } from './pick-progress'

export interface WorkshopPickQueueRow {
  id: string
  orderNo: string
  priority: WorkshopPickListRow['priority']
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

export function toPickQueueRow(order: WorkshopPickListRow): WorkshopPickQueueRow {
  return {
    id: order.id,
    orderNo: order.order_number,
    priority: order.priority,
    customer: order.customer_name ?? i18n.t('pick.dealerStock', { ns: 'workshop' }),
    vehicle: formatVehicleLabel(order.vehicle),
    plate: order.vehicle.plate ?? '',
    mechanic: order.mechanic_name ?? '',
    neededFrom: order.scheduled_start_at,
    stagingProgress: order.staging,
    stagingLocationId: order.staging_location_id,
    stage: order.pick_stage,
    approval: order.pick_approval,
    boxToReturn: order.box_to_return,
    pickProgress: order.progress,
  }
}
