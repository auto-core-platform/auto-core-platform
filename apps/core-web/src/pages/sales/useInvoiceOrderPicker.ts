import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import type { SalesOrder } from '@/api/types'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { wantsInvoiceOrderPicker } from './invoice-order-picker-state'
import { invoiceDraftRequestFor, type InvoiceDraftCreateRequest } from './useInvoicePendingCreate'

/** Open state and pick handlers of the order picker on the invoice list. Cmd+K opens it with `?action=`. */
export function useInvoiceOrderPicker(submit: (request: InvoiceDraftCreateRequest) => void) {
  const navigate = useNavigate()
  const location = useLocation()
  const [open, onOpenChange] = useState(() => wantsInvoiceOrderPicker(location.state))
  const openPicker = useCallback(() => onOpenChange(true), [])
  useActionParamOpen(ENTITY_ACTION_IDS.invoiceCreateFromOrder, openPicker)

  // The redirect state is used once: Back or a reload must not reopen the picker.
  const hasPickerState = wantsInvoiceOrderPicker(location.state)
  useEffect(() => {
    if (hasPickerState) navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
  }, [hasPickerState, location.pathname, location.search, navigate])

  return {
    openPicker,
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
