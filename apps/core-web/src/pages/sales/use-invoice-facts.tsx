import { useTranslation } from 'react-i18next'
import { can, type Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useSalesOrder } from '@/api/sales-orders'
import type { Invoice } from '@/api/types'
import { isSettleableStatus } from '@/components/finance/invoice-settlement-state'
import type { PageFact } from '@/components/page/RecordPage'
import { isCollectiveInvoice } from '@/features/actions/invoice-actions'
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

/** The sales order behind the invoice, as far as the member may read it; a workshop order comes before it. */
function readableSalesOrderId(invoice: Invoice, access: Access): string | null {
  if (invoice.workshop_order_id || isFreeInvoice(invoice)) return null
  return can(access, 'sales.order.read') ? (invoice.sales_order_id ?? null) : null
}

function useSalesOrderFact(invoice: Invoice) {
  const { isOtherSite } = useInvoiceSite(invoice)
  const id = readableSalesOrderId(invoice, useAccess())
  // The order lives at the invoice's site: from another one the number comes with the invoice (AUT-2848).
  const { data } = useSalesOrder(isOtherSite ? '' : (id ?? ''))
  if (!id) return null
  return { value: data?.order_number ?? invoice.sales_order?.order_number ?? '–', to: at(APP_ROUTE_PATHS.salesOrderDetail, id) }
}

/** The order the invoice was created from. */
function useOriginOrder(invoice: Invoice, workshopOrderNumber: string | undefined): PageFact | null {
  const { t } = useTranslation('sales')
  const canReadWorkshop = can(useAccess(), 'workshop.order.read')
  const salesOrder = useSalesOrderFact(invoice)
  const fact = { id: 'order', label: t('invoices.detail.order') }
  if (!invoice.workshop_order_id) return salesOrder && { ...fact, ...salesOrder }
  if (!canReadWorkshop) return null
  return { ...fact, value: workshopOrderNumber ?? invoice.workshop_order?.order_number ?? '–', to: at(APP_ROUTE_PATHS.workshopOrderDetail, invoice.workshop_order_id) }
}

/** A collective invoice has many orders: they stand with their deliveries in the lines (AUT-4537). */
function useCollectiveFact(invoice: Invoice): PageFact | null {
  const { t } = useTranslation('sales')
  if (!isCollectiveInvoice(invoice)) return null
  return {
    id: 'collective',
    label: t('invoices.collective.title'),
    value: t('invoices.list.delivered.deliveries', { count: invoice.collective_deliveries?.length ?? 0 }),
  }
}

function DueDate({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  // AUT-3315: a draft has no invoice date yet, and only a hand-set due date is final.
  if (invoice.status === 'DRAFT' && !invoice.due_date_manual) return t('invoices.draft.setOnIssue')
  return <span className={getInvoiceOverdueDays(invoice) > 0 ? 'text-destructive' : undefined}>{formatDateShort(invoice.due_date)}</span>
}

/** Who, which car, from which order, and until when. On a phone the due date counts while money is open, the car afterwards. */
export function useInvoiceFacts(invoice: Invoice, workshopOrderNumber: string | undefined): (PageFact | null)[] {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const order = useOriginOrder(invoice, workshopOrderNumber)
  const collective = useCollectiveFact(invoice)
  const { vehicle } = invoice
  const isOpen = isSettleableStatus(invoice.status) && Number(invoice.outstanding_amount ?? 0) > 0
  return [
    {
      id: 'customer',
      label: t('invoices.detail.customer'),
      value: invoiceCustomerName(invoice),
      detail: invoice.customer.phone,
      important: true,
      to: can(access, 'customer.read') ? at(APP_ROUTE_PATHS.customerDetail, invoice.customer_id) : null,
    },
    vehicle
      ? {
          id: 'vehicle',
          label: t('invoices.detail.vehicle'),
          value: [vehicle.plate, formatMakeModel(vehicle.make, vehicle.model)].filter(Boolean).join(' · '),
          to: can(access, 'vehicle.read') ? at(APP_ROUTE_PATHS.vehicleDetail, invoice.vehicle_id ?? vehicle.id) : null,
          important: !isOpen,
        }
      : null,
    order,
    collective,
    { id: 'due', label: t('invoices.detail.dueDate'), value: <DueDate invoice={invoice} />, important: isOpen },
  ]
}
