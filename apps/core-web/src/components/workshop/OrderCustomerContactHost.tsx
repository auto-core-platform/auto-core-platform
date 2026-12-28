import { useCallback, useState } from 'react'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { canActOnReadyEmail, canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { CustomerContactDialog } from './CustomerContactDialog'
import type { CustomerContactRequest } from './customer-contact-context'

/** Opens the contact dialog on the order page for the Cmd+K entries `?action=…` (AUT-3756). */
export function OrderCustomerContactHost({ order }: { order: WorkshopOrder }) {
  const access = useAccess()
  const [mode, setMode] = useState<CustomerContactRequest['mode'] | null>(null)
  const dispatch = useCallback(
    (actionId: string) => {
      const inform = actionId === ENTITY_ACTION_IDS.workOrderInformCustomer
      if (!inform && actionId !== ENTITY_ACTION_IDS.workOrderReportDelay) return false
      if (!access.ready) return false
      if (inform ? canActOnReadyEmail(access) : canUpdateWorkshopOrder(access)) setMode(inform ? 'inform' : 'delay')
      return true
    },
    [access],
  )
  useActionParamDispatch(dispatch)
  if (!mode) return null
  return (
    <CustomerContactDialog
      request={{
        orderId: order.id,
        orderNumber: order.order_number,
        mode,
        pickupPromisedAt: order.pickup_promised_at ? String(order.pickup_promised_at) : null,
      }}
      onClose={() => setMode(null)}
    />
  )
}
