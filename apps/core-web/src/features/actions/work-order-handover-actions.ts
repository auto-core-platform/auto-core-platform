import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { KeyRound, Undo2 } from 'lucide-react'

import { canActOnReadyEmail } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderDetailPath } from './work-order-detail-actions'

export type WorkOrderHandoverActionRecord = {
  orderId: string
  orderStatus: string
  /** `vehicle_handed_over_at` of the order: set once the customer took the car. */
  handedOverAt: string | Date | null | undefined
}

export type WorkOrderHandoverActionContext = {
  navigate: NavigateFunction
  /** Set where the order page or the board can record the handover directly. */
  page?: { handOver?: (orderId: string) => void; revertHandover?: (orderId: string) => void }
}

function runOnPageOrOpenOrder(
  context: WorkOrderHandoverActionContext,
  onPage: ((orderId: string) => void) | undefined,
  orderId: string,
  actionId: string,
) {
  if (onPage) {
    onPage(orderId)
    return
  }
  context.navigate(buildActionDialogHref(workOrderDetailPath(orderId), actionId))
}

/** A COMPLETED or INVOICED order that was not handed over yet; payment never matters (AUT-2650, AUT-3325). */
export function canHandOverVehicle(record: WorkOrderHandoverActionRecord): boolean {
  return (record.orderStatus === 'COMPLETED' || record.orderStatus === 'INVOICED') && !record.handedOverAt
}

/** A recorded handover can be taken back, except on an invoiced order (AUT-3750). */
export function canRevertVehicleHandover(record: WorkOrderHandoverActionRecord): boolean {
  return Boolean(record.handedOverAt) && record.orderStatus !== 'INVOICED'
}

/** "Fahrzeug übergeben" on the order header, the pickup card of the board and in Cmd+K (AUT-2650). */
export function createWorkOrderHandoverActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkOrderHandoverActionRecord, WorkOrderHandoverActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderVehicleHandover,
      kind: 'run',
      label: t('handover.action'),
      icon: KeyRound,
      isAllowed: canActOnReadyEmail,
      isEnabled: canHandOverVehicle,
      run: (record, context) => {
        runOnPageOrOpenOrder(context, context.page?.handOver, record.orderId, ENTITY_ACTION_IDS.workOrderVehicleHandover)
      },
    },
    {
      id: ENTITY_ACTION_IDS.workOrderVehicleHandoverRevert,
      kind: 'run',
      label: t('handover.revert'),
      icon: Undo2,
      isAllowed: canActOnReadyEmail,
      isEnabled: canRevertVehicleHandover,
      run: (record, context) => {
        runOnPageOrOpenOrder(context, context.page?.revertHandover, record.orderId, ENTITY_ACTION_IDS.workOrderVehicleHandoverRevert)
      },
    },
  ]
}
