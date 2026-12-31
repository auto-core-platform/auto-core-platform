import { useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { salesOrderDetailQueryOptions } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { createSalesOrderHandOverAction } from '@/features/actions/sales-order-row-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { flushOrderEdits } from './sales-order-edit-flush'
import { handOverRefusal } from './sales-order-hand-over'

/** "Übergeben" of a sales order (AUT-4530) with the order its dialog shows. `held`: lines are not stored yet or another step runs. */
export function useSalesOrderHandOver(order: SalesOrder, held: boolean) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const queryClient = useQueryClient()
  // The snapshot the dialog opened with: the page reloads the order while it is open.
  const [opened, setOpened] = useState<SalesOrder | null>(null)
  const [opening, setOpening] = useState(false)
  const openingRef = useRef(false)

  const load = async () => {
    if (!(await flushOrderEdits(order.id))) return
    // Always from the server: after a save the cached order still has its old `updatedAt`.
    const fresh = await queryClient.fetchQuery({ ...salesOrderDetailQueryOptions(order.id), staleTime: 0 })
    if (fresh.handover_offered) setOpened(fresh)
    else toast.error(handOverRefusal(fresh))
  }

  const open = async () => {
    if (openingRef.current) return
    openingRef.current = true
    setOpening(true)
    try {
      await load()
    } catch (error: unknown) {
      toast.error(translateSalesApiError(t, error, 'errors.loadFailed'))
    } finally {
      openingRef.current = false
      setOpening(false)
    }
  }

  const action = useMemo(() => createSalesOrderHandOverAction(t), [t])
  const run = useStableRun(() => void open())
  const context = useMemo(() => ({ run }), [run])
  // Cmd+K offers it only while its button can be clicked.
  const runnable = action.isEnabled(order) && !held && !opening && opened === null
  const definitions = useMemo(() => (runnable ? [action] : []), [action, runnable])
  usePublishCurrentRecordActions('sales_order', order, definitions, context, access, order.order_number)

  return { action, record: order, context, access, opening, opened, close: () => setOpened(null) }
}

export type SalesOrderHandOverStep = ReturnType<typeof useSalesOrderHandOver>
