import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Mail } from 'lucide-react'

import { canInformRescheduledCustomer } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderDetailPath } from './work-order-detail-actions'

export type WorkOrderRescheduleNoticeActionRecord = {
  orderId: string
  /** True while the order's move was not yet communicated to the customer (a case is open). */
  customerNotInformed: boolean
}

export type WorkOrderRescheduleNoticeActionContext = {
  navigate: NavigateFunction
  page?: { open?: () => void }
}

/** "Kunde informieren" for an order whose moved appointment the customer does not know yet (AUT-2078). */
export function createWorkOrderRescheduleNoticeActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkOrderRescheduleNoticeActionRecord, WorkOrderRescheduleNoticeActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer,
      kind: 'dialog',
      label: t('planner.bookingMenu.informCustomer'),
      icon: Mail,
      isAllowed: canInformRescheduledCustomer,
      isEnabled: (record) => record.customerNotInformed,
      run: (record, context) => {
        if (context.page?.open) {
          context.page.open()
          return
        }
        context.navigate(
          buildActionDialogHref(workOrderDetailPath(record.orderId), ENTITY_ACTION_IDS.workOrderInformRescheduledCustomer),
        )
      },
    },
  ]
}
