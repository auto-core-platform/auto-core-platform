import { Navigate } from 'react-router-dom'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Router state that opens the order picker on the invoice list. */
export const INVOICE_ORDER_PICKER_STATE = { openOrderPicker: true } as const

export function wantsInvoiceOrderPicker(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && (state as { openOrderPicker?: unknown }).openOrderPicker === true)
}

/** Route element of the old `/sales/invoices/new`: the order picker now opens on the invoice list. */
export function SalesInvoiceNewRedirect() {
  return <Navigate to={APP_ROUTE_PATHS.salesInvoices} replace state={INVOICE_ORDER_PICKER_STATE} />
}
