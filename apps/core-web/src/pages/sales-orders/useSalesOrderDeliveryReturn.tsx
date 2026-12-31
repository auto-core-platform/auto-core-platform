import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { SalesOrder } from '@/api/types'
import { createSalesOrderDeliveryReturnAction } from '@/features/actions/sales-order-row-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import type { ReturnRequest } from './sales-order-delivery-return'

/**
 * "Rückgabe" of a delivered order (AUT-4534). `held`: another step of the page runs.
 * The page keeps a request without a clear answer, also while the dialog is closed: a partial return leaves the order
 * delivered, so a repeated one with a new key would book twice.
 */
export function useSalesOrderDeliveryReturn(order: SalesOrder, held: boolean) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  // The snapshot the dialog opened with: the page reloads the order while it is open.
  const [opened, setOpened] = useState<SalesOrder | null>(null)
  const [unclear, setUnclear] = useState<ReturnRequest | null>(null)

  const action = useMemo(() => createSalesOrderDeliveryReturnAction(t), [t])
  const run = useStableRun(() => setOpened(unclear?.order ?? order))
  const context = useMemo(() => ({ run }), [run])
  // Cmd+K offers it only while its button can be clicked.
  const runnable = action.isEnabled(order) && !held && opened === null
  const definitions = useMemo(() => (runnable ? [action] : []), [action, runnable])
  usePublishCurrentRecordActions('sales_order', order, definitions, context, access, order.order_number)

  return { action, record: order, context, access, held, opened, close: () => setOpened(null), unclear, setUnclear }
}

export type SalesOrderDeliveryReturnStep = ReturnType<typeof useSalesOrderDeliveryReturn>
