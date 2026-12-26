import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { CalendarPlus, CarFront, LogIn, Undo2 } from 'lucide-react'

import { canUpdateWorkshopOrder } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderDetailPath } from './work-order-detail-actions'

export type CarAwayStep = 'take' | 'arrive' | 'plan' | 'undo'

export type WorkOrderCarAwayActionRecord = {
  orderId: string
  orderStatus: string
  /** `car_with_customer_since` of the order. */
  carWithCustomerSince: string | Date | null | undefined
}

export type WorkOrderCarAwayActionContext = {
  navigate: NavigateFunction
  /** Set on the order page, which opens the dialogs itself. */
  page?: { open: (step: CarAwayStep) => void }
}

const away = (record: WorkOrderCarAwayActionRecord) => Boolean(record.carWithCustomerSince)

const STEPS = [
  { id: ENTITY_ACTION_IDS.workOrderCarAway, step: 'take', icon: CarFront, label: 'carAway.take' },
  { id: ENTITY_ACTION_IDS.workOrderCarArrival, step: 'arrive', icon: LogIn, label: 'carAway.arrive' },
  { id: ENTITY_ACTION_IDS.workOrderPlanNextVisit, step: 'plan', icon: CalendarPlus, label: 'carAway.plan' },
  { id: ENTITY_ACTION_IDS.workOrderCarAwayUndo, step: 'undo', icon: Undo2, label: 'carAway.undo' },
] as const

/** "Kunde nimmt das Auto mit" and what follows, on the order page and in Cmd+K (AUT-4621). */
export function createWorkOrderCarAwayActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkOrderCarAwayActionRecord, WorkOrderCarAwayActionContext>[] {
  return STEPS.map(({ id, step, icon, label }) => ({
    id,
    kind: 'run',
    label: t(label),
    icon,
    isAllowed: canUpdateWorkshopOrder,
    isEnabled: (record) =>
      step === 'take' ? record.orderStatus === 'IN_PROGRESS' && !away(record) : away(record),
    run: (record, context) => {
      if (context.page) context.page.open(step)
      else context.navigate(buildActionDialogHref(workOrderDetailPath(record.orderId), id))
    },
  }))
}
