import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import type { WorkshopOrder } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { OrderPriorityBadge } from '@/components/workshop/OrderPriorityBadge'
import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { getPickNeededFrom } from '@/features/workshop/pick-utils'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatTimeInZone, resolvedSystemTimeZone } from '@/lib/format'
import { relativeDayLabel } from '@/pages/mechanic/mechanic-queue-schedule'

/** Order number (leads to the order) and status in the head of the pick drawer. */
export function PickDrawerOrderBadges({ order, statusLabel, onClose }: {
  order: WorkshopOrder | null | undefined
  statusLabel: string
  onClose: () => void
}) {
  const { pathname } = useLocation()
  if (!order?.order_number) return null
  const orderPath = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', order.id)
  return (
    <>
      <Link
        to={orderPath}
        className='inline-flex min-h-11 min-w-11 items-center md:min-h-0'
        // On the order's own page the link changes nothing: close the drawer to show it.
        onClick={pathname === orderPath ? onClose : undefined}
      >
        <Badge variant='outline' className='underline underline-offset-4'>{order.order_number}</Badge>
      </Link>
      <OrderPriorityBadge priority={order.priority} />
      <Badge variant='outline' className='max-w-full whitespace-normal text-left break-words'>
        {statusLabel}
      </Badge>
    </>
  )
}

/** "W-11147T · 2019 Opel Astra · Lukas Hofer · Heute 10:00": which car the parts are for (AUT-4095). */
export function PickDrawerVehicleLine({ order, mechanicName }: {
  order: WorkshopOrder | null | undefined
  /** From the queue row, for an order read that carries no name. */
  mechanicName: string | null | undefined
}) {
  const { t } = useTranslation('workshop')
  if (!order) return null
  const start = getPickNeededFrom(order)
  const zone = resolvedSystemTimeZone()
  const line = joinLabelParts([
    order.vehicle?.plate,
    formatVehicleLabel(order.vehicle),
    order.mechanic_name ?? mechanicName,
    start ? relativeDayLabel(new Date(start), formatTimeInZone(start, zone), new Date(), t, zone) : null,
  ])
  if (!line) return null
  return (
    <p className='mt-2 text-sm font-medium break-words' data-testid='pick-drawer-vehicle-line'>
      {line}
    </p>
  )
}
