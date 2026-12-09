import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { useSalesOrder } from '@/api/sales-orders'
import { useWorkshopOrder } from '@/api/workshop'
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

function WorkshopOriginRow({ orderId, canRead }: { orderId: string; canRead: boolean }) {
  const { t } = useTranslation('sales')
  const { data } = useWorkshopOrder(canRead ? orderId : '')
  const number = canRead ? data?.order_number : undefined
  return (
    <RecordRow
      label={t('invoices.detail.workshopOrder')}
      text={number ?? '–'}
      to={canRead ? APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId) : null}
    />
  )
}

function SalesOriginRow({ orderId, canRead }: { orderId: string; canRead: boolean }) {
  const { t } = useTranslation('sales')
  const { data } = useSalesOrder(canRead ? orderId : '')
  const number = canRead ? data?.order_number : undefined
  return (
    <RecordRow
      label={t('invoices.detail.salesOrder')}
      text={number ?? '–'}
      to={canRead ? APP_ROUTE_PATHS.salesOrderDetail.replace(':id', orderId) : null}
    />
  )
}

/** The order the invoice was created from (workshop order wins over sales order). */
export function InvoiceOriginOrderRow({ invoice }: { invoice: Invoice }) {
  const access = useAccess()
  if (invoice.workshop_order_id) {
    return <WorkshopOriginRow orderId={invoice.workshop_order_id} canRead={can(access, 'workshop.order.read')} />
  }
  if (invoice.sales_order_id) {
    return <SalesOriginRow orderId={invoice.sales_order_id} canRead={can(access, 'sales.order.read')} />
  }
  return null
}
