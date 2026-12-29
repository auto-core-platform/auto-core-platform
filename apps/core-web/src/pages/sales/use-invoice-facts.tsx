import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useSalesOrder } from '@/api/sales-orders'
import type { Invoice } from '@/api/types'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import type { PageFact } from '@/components/page/RecordPage'
import { formatMakeModel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort } from '@/lib/format'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'
import { isFreeInvoice } from './free-invoice'
import { useInvoiceSite } from './use-invoice-site'

const at = (path: string, id: string) => path.replace(':id', id)

export function invoiceCustomerName({ customer }: Invoice) {
  return customer.type === 'COMPANY' && customer.company_name ? customer.company_name : `${customer.first_name} ${customer.last_name}`.trim()
}

/** AUT-4520: due on the invoice day and still open: ask for the payment, without blocking anything. */
export function asksForPayment(invoice: Invoice) {
  return isSettleableStatus(invoice.status) && invoice.payment_terms?.days === 0 && Number(invoice.outstanding_amount ?? 0) > 0
}

/** The number of the sales order behind the invoice; null when there is none or the member may not read it. */
function useSalesOrderNumber(invoice: Invoice): string | null {
  const access = useAccess()
  const { isOtherSite } = useInvoiceSite(invoice)
  const { workshop_order_id: workshopId, sales_order_id: salesId } = invoice
  const isReadable = Boolean(salesId) && !workshopId && !isFreeInvoice(invoice) && can(access, 'sales.order.read')
  // The order lives at the invoice's site: from another one the number comes with the invoice (AUT-2848).
  const { data } = useSalesOrder(isReadable && !isOtherSite && salesId ? salesId : '')
  return isReadable ? (data?.order_number ?? invoice.sales_order?.order_number ?? '–') : null
}

/** The order the invoice was created from; the workshop order wins. */
function useOriginOrder(invoice: Invoice, workshopOrderNumber: string | undefined): PageFact | null {
  const { t } = useTranslation('sales')
  const canReadWorkshop = can(useAccess(), 'workshop.order.read')
  const salesOrderNumber = useSalesOrderNumber(invoice)
  const fact = { id: 'order', label: t('invoices.detail.order') }
  if (invoice.workshop_order_id) {
    const value = workshopOrderNumber ?? invoice.workshop_order?.order_number ?? '–'
    return canReadWorkshop ? { ...fact, value, to: at(APP_ROUTE_PATHS.workshopOrderDetail, invoice.workshop_order_id) } : null
  }
  if (!invoice.sales_order_id || salesOrderNumber === null) return null
  return { ...fact, value: salesOrderNumber, to: at(APP_ROUTE_PATHS.salesOrderDetail, invoice.sales_order_id) }
}

function DueDate({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  // AUT-3315: a draft has no invoice date yet, and only a hand-set due date is final.
  if (invoice.status === 'DRAFT' && !invoice.due_date_manual) return t('invoices.draft.setOnIssue')
  return <span className={getInvoiceOverdueDays(invoice) > 0 ? 'text-destructive' : undefined}>{formatDateShort(invoice.due_date)}</span>
}

/** Who, which car, from which order, and until when. */
export function useInvoiceFacts(invoice: Invoice, workshopOrderNumber: string | undefined): (PageFact | null)[] {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const order = useOriginOrder(invoice, workshopOrderNumber)
  const { vehicle } = invoice
  return [
    {
      id: 'customer',
      label: t('invoices.detail.customer'),
      value: [invoiceCustomerName(invoice), invoice.customer.phone].filter(Boolean).join(' · '),
      to: can(access, 'customer.read') ? at(APP_ROUTE_PATHS.customerDetail, invoice.customer_id) : null,
    },
    vehicle
      ? {
          id: 'vehicle',
          label: t('invoices.detail.vehicle'),
          value: [vehicle.plate, formatMakeModel(vehicle.make, vehicle.model)].filter(Boolean).join(' · '),
          to: can(access, 'vehicle.read') ? at(APP_ROUTE_PATHS.vehicleDetail, invoice.vehicle_id ?? vehicle.id) : null,
        }
      : null,
    order,
    { id: 'due', label: t('invoices.detail.dueDate'), value: <DueDate invoice={invoice} /> },
  ]
}
