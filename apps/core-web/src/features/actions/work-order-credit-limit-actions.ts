import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { CircleAlert } from 'lucide-react'

import { canUpdateWorkshopOrder } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderDetailPath } from './work-order-detail-actions'

export type WorkOrderCreditLimitActionRecord = {
  orderId: string
  /** True while the order is released to the shop and not yet finished: only then is a limit asked about. */
  inShop: boolean
}

export type WorkOrderCreditLimitActionContext = {
  navigate: NavigateFunction
  page?: { open?: () => void }
}

/** AUT-4907: confirm a workshop order that goes above the credit limit of its payer. */
export function createWorkOrderCreditLimitActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkOrderCreditLimitActionRecord, WorkOrderCreditLimitActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderConfirmCreditLimit,
      kind: 'dialog',
      label: t('orderPage.creditLimit.action'),
      icon: CircleAlert,
      isAllowed: canUpdateWorkshopOrder,
      isEnabled: (record) => record.inShop,
      run: (record, context) => {
        if (context.page?.open) {
          context.page.open()
          return
        }
        context.navigate(buildActionDialogHref(workOrderDetailPath(record.orderId), ENTITY_ACTION_IDS.workOrderConfirmCreditLimit))
      },
    },
  ]
}
