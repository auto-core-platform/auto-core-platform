import { isFreeInvoice } from './free-invoice'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { useSalesOrder } from '@/api/sales-orders'
import { useWorkshopOrder } from '@/api/workshop'
import { useInvoiceSite } from './use-invoice-site'
import type { Invoice } from '@/api/types'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** A linked record: a link when the member may read it, plain text otherwise. */
function RecordRow({ label, text, to }: { label: string; text: string; to: string | null }) {
  return (
    <div>
      <div className="text-muted-foreground">{label}</div>
      {to ? (
        <Link to={to} className="font-medium text-primary hover:underline inline-flex min-h-11 items-center">
          {text}
        </Link>
      ) : (
        <div className="font-medium">{text}</div>
      )}
    </div>
  )
}

export function InvoiceCustomerRow({ invoice, name }: { invoice: Invoice; name: string }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const phone = invoice.customer.phone
  const to = can(access, 'customer.read') ? APP_ROUTE_PATHS.customerDetail.replace(':id', invoice.customer_id) : null
  return (
    <RecordRow
      label={t('invoices.detail.customer')}
      text={phone ? `${name} · ${phone}` : name}
      to={to}
    />
  )
}

export function InvoiceVehicleRow({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const vehicle = invoice.vehicle
  if (!vehicle) return null
  const label = [vehicle.plate, `${vehicle.make} ${vehicle.model}`.trim()].filter(Boolean).join(' · ')
  const vehicleId = invoice.vehicle_id ?? vehicle.id
  const to = can(access, 'vehicle.read') ? APP_ROUTE_PATHS.vehicleDetail.replace(':id', vehicleId) : null
  return <RecordRow label={t('invoices.detail.vehicle')} text={label} to={to} />
}

function WorkshopOriginRow({
  orderId,
  canRead,
  isOtherSite,
  fallbackNumber,
}: {
  orderId: string
  canRead: boolean
  isOtherSite: boolean
  fallbackNumber?: string
}) {
  const { t } = useTranslation('sales')
  // The order lives at the invoice's site: the number comes with the invoice, no 404 read (AUT-2848).
  const { data } = useWorkshopOrder(canRead && !isOtherSite ? orderId : '')
  if (!canRead) return null
  const number = data?.order_number ?? fallbackNumber
  return (
    <RecordRow
      label={t('invoices.detail.workshopOrder')}
      text={number ?? '–'}
      to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)}
    />
  )
}

function SalesOriginRow({
  orderId,
  canRead,
  isOtherSite,
  fallbackNumber,
}: {
  orderId: string
  canRead: boolean
  isOtherSite: boolean
  fallbackNumber?: string
}) {
  const { t } = useTranslation('sales')
  const { data } = useSalesOrder(canRead && !isOtherSite ? orderId : '')
  if (!canRead) return null
  const number = data?.order_number ?? fallbackNumber
  return (
    <RecordRow
      label={t('invoices.detail.salesOrder')}
      text={number ?? '–'}
      to={APP_ROUTE_PATHS.salesOrderDetail.replace(':id', orderId)}
    />
  )
}

/** The order the invoice was created from (workshop order wins over sales order). */
export function InvoiceOriginOrderRow({ invoice }: { invoice: Invoice }) {
  const access = useAccess()
  const { isOtherSite } = useInvoiceSite(invoice)
  if (invoice.workshop_order_id) {
    return (
      <WorkshopOriginRow
        orderId={invoice.workshop_order_id}
        canRead={can(access, 'workshop.order.read')}
        isOtherSite={isOtherSite}
        fallbackNumber={invoice.workshop_order?.order_number}
      />
    )
  }
  if (invoice.sales_order_id && !isFreeInvoice(invoice)) {
    return (
      <SalesOriginRow
        orderId={invoice.sales_order_id}
        canRead={can(access, 'sales.order.read')}
        isOtherSite={isOtherSite}
        fallbackNumber={invoice.sales_order?.order_number}
      />
    )
  }
  return null
}
