import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { WorkshopOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { prepOrderAppointment, prepOrderValue, useVehicleStockPrepOrders } from '@/features/actions/vehicle-stock-prep-orders'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency, formatDateTime } from '@/lib/format'

function PrepOrderRow({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('vehicleStock')
  const appointment = prepOrderAppointment(order)
  return (
    <li data-testid="stock-prep-order" className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      <div>
        <div className="text-xs text-muted-foreground">{t('stockDetail.prep.order')}</div>
        <Link
          to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', order.id)}
          className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
        >
          {order.order_number}
        </Link>
      </div>
      <div>
        <div className="text-xs text-muted-foreground">{t('stockDetail.prep.status')}</div>
        <StatusBadge status={order.status} />
      </div>
      <div>
        <div className="text-xs text-muted-foreground">{t('stockDetail.prep.appointment')}</div>
        <div>{appointment ? formatDateTime(appointment) : t('stockDetail.prep.noAppointment')}</div>
      </div>
      <div>
        <div className="text-xs text-muted-foreground">{t('stockDetail.prep.value')}</div>
        <div className="font-medium">{formatCurrency(prepOrderValue(order))}</div>
      </div>
    </li>
  )
}

export function StockPrepPanel({ vehicleId }: { vehicleId: string }) {
  const { orders, isLoading, isError } = useVehicleStockPrepOrders(vehicleId)
  const { t } = useTranslation('vehicleStock')

  return (
    <div className="rounded-lg border p-4 space-y-3" data-testid="stock-prep-panel">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t('stockDetail.prep.title')}</h2>
      {isError ? (
        <div role="alert" className="text-sm text-destructive">{t('stockDetail.prep.loadFailed')}</div>
      ) : orders.length > 0 ? (
        <ul className="space-y-4">
          {orders.map((order) => (
            <PrepOrderRow key={order.id} order={order} />
          ))}
        </ul>
      ) : isLoading ? null : (
        <Empty className="p-6 md:p-6">
          <EmptyDescription>{t('stockDetail.prep.none')}</EmptyDescription>
        </Empty>
      )}
    </div>
  )
}
