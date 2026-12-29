import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import type { SalesOrder } from '@/api/types'
import { createSalesOrderCancelAction } from '@/features/actions/sales-order-row-actions'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { SalesOrderCancelDialog } from './SalesOrderCancelDialog'

/** "Stornieren" of the detail page with its dialog; also opens from the row menu and Cmd+K link (`?action=`). */
export function useSalesOrderCancel(order: SalesOrder) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const action = useMemo(() => createSalesOrderCancelAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const runContext = useMemo(() => ({ navigate, onCancel: () => setOpen(true) }), [navigate])
  useRegistryActionParam(definitions, order, runContext, access)

  return { action, runContext, dialog: <SalesOrderCancelDialog open={open} onOpenChange={setOpen} order={order} /> }
}
