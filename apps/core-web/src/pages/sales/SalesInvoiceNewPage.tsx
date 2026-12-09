import { Navigate } from 'react-router-dom'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { INVOICE_ORDER_PICKER_STATE } from './invoice-order-picker-state'

/** Old entry point: the order picker now opens on the invoice list. */
export default function SalesInvoiceNewPage() {
  return <Navigate to={APP_ROUTE_PATHS.salesInvoices} replace state={INVOICE_ORDER_PICKER_STATE} />
}
