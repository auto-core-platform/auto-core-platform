import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { CalendarClock, Mail, Phone, PhoneCall, PhoneOff } from 'lucide-react'

import { canActOnReadyEmail, canUpdateWorkshopOrder } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderDetailPath } from './work-order-detail-actions'

export type WorkOrderContactActionRecord = {
  orderId: string
  orderStatus: string
  handedOverAt: string | Date | null | undefined
}

export type WorkOrderContactActionContext = {
  navigate: NavigateFunction
  /** Set where the dialog can be opened in place (board and order page). */
  page?: { inform?: () => void; reportDelay?: () => void }
}

/** The work is not finished yet, so the promised pickup can still move. */
export function canReportDelay({ orderStatus }: Pick<WorkOrderContactActionRecord, 'orderStatus'>): boolean {
  return orderStatus === 'SCHEDULED' || orderStatus === 'INTAKE' || orderStatus === 'IN_PROGRESS'
}

/** An unfinished order, or a finished car that still waits for its customer (AUT-3756). */
function canInformCustomer(record: WorkOrderContactActionRecord): boolean {
  if (canReportDelay(record)) return true
  return (record.orderStatus === 'COMPLETED' || record.orderStatus === 'INVOICED') && !record.handedOverAt
}

/** "Kunde informieren" and "Verzögerung melden" on the board, on the order and in Cmd+K (AUT-3756). */
export function createWorkOrderContactActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkOrderContactActionRecord, WorkOrderContactActionContext>[] {
  const open = (record: WorkOrderContactActionRecord, context: WorkOrderContactActionContext, id: string, inPlace?: () => void) => {
    if (inPlace) inPlace()
    else context.navigate(buildActionDialogHref(workOrderDetailPath(record.orderId), id))
  }
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderInformCustomer,
      kind: 'dialog',
      label: t('customerContact.action'),
      icon: Phone,
      isAllowed: canActOnReadyEmail,
      isEnabled: canInformCustomer,
      run: (record, context) => open(record, context, ENTITY_ACTION_IDS.workOrderInformCustomer, context.page?.inform),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderReportDelay,
      kind: 'dialog',
      label: t('customerContact.reportDelay'),
      icon: CalendarClock,
      isAllowed: canUpdateWorkshopOrder,
      isEnabled: canReportDelay,
      run: (record, context) => open(record, context, ENTITY_ACTION_IDS.workOrderReportDelay, context.page?.reportDelay),
    },
  ]
}

export type WorkOrderContactStepContext = {
  sendEmail?: () => void
  reached?: () => void
  notReached?: () => void
}

/** The steps inside the contact dialog; they exist only while it is open. */
export function createWorkOrderContactStepActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<Pick<WorkOrderContactActionRecord, 'orderId'>, WorkOrderContactStepContext>[] {
  const step = (
    id: string,
    label: string,
    icon: typeof Mail,
    run: (context: WorkOrderContactStepContext) => void,
  ): EntityActionDefinition<Pick<WorkOrderContactActionRecord, 'orderId'>, WorkOrderContactStepContext> => ({
    id,
    kind: 'run',
    label,
    icon,
    isAllowed: canActOnReadyEmail,
    isEnabled: () => true,
    run: (_record, context) => run(context),
  })
  return [
    step(ENTITY_ACTION_IDS.workOrderContactEmail, t('customerContact.email'), Mail, (context) => context.sendEmail?.()),
    step(ENTITY_ACTION_IDS.workOrderContactReached, t('customerContact.reached'), PhoneCall, (context) => context.reached?.()),
    step(ENTITY_ACTION_IDS.workOrderContactNotReached, t('customerContact.notReached'), PhoneOff, (context) => context.notReached?.()),
  ]
}
