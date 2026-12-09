import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import type { SalesOrder } from '@/api/types'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { wantsInvoiceOrderPicker } from './invoice-order-picker-state'
import { invoiceDraftRequestFor, type InvoiceDraftCreateRequest } from './useInvoicePendingCreate'

/** Open state and pick handlers of the order picker on the invoice list. */
export function useInvoiceOrderPicker(submit: (request: InvoiceDraftCreateRequest) => void) {
  const navigate = useNavigate()
  const location = useLocation()
  const [open, onOpenChange] = useState(() => wantsInvoiceOrderPicker(location.state))

  return {
    openPicker: () => onOpenChange(true),
    dialogProps: {
      open,
      onOpenChange,
      onCreate: (order: SalesOrder) => {
        onOpenChange(false)
        submit(invoiceDraftRequestFor(order))
      },
      onOpenDraft: (order: SalesOrder) => {
        onOpenChange(false)
        if (order.invoice) navigate(APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', order.invoice.id))
      },
    },
  }
}
