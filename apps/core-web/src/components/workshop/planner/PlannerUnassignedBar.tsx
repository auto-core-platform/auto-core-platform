import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { CalendarPlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { components } from '@/api/generated/openapi'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'

export type PlannerUnassignedOrder = components['schemas']['PlannerUnassignedOrderDto']

type PlannerUnassignedBarProps = {
  orders: PlannerUnassignedOrder[]
  /** All matching orders; `orders` holds only the first rows. */
  total: number
  timezone: string
  /** AUT-4906: the service advisor filter the rows were narrowed by; the order list opens with the same one. */
  serviceAdvisor?: string
  onSchedule: (order: PlannerUnassignedOrder) => void
}

function vehicleLabel(order: PlannerUnassignedOrder): string {
  const { vehicle } = order
  if (!vehicle) return ''
  return joinLabelParts([formatVehicleLabel(vehicle), vehicle.plate])
}

/** Active orders without a bay (AUT-2072): they have no grid row, so they are listed here and planned onto a bay. */
export function PlannerUnassignedBar({ orders, total, timezone, serviceAdvisor, onSchedule }: PlannerUnassignedBarProps) {
  const { t } = useTranslation('workshop')
  if (orders.length === 0) return null

  return (
    <section
      data-testid="planner-unassigned"
      aria-label={t('planner.unassigned.region')}
      className="rounded-lg border bg-card px-3 py-2 text-sm"
    >
      <h2 className="mb-1 font-semibold">{t('planner.unassigned.title', { count: Math.max(total, orders.length) })}</h2>
      <ul className="divide-y">
        {orders.map((order) => (
          <li
            key={order.orderId}
            data-testid={`planner-unassigned-${order.orderId}`}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <Link to={`/workshop/orders/${order.orderId}`} className="inline-flex min-h-11 items-center font-medium hover:underline md:min-h-0">
                {order.orderNumber}
              </Link>
              <span className="text-muted-foreground">
                {[
                  vehicleLabel(order),
                  order.carWithCustomer ? t('carAway.markShort') : null,
                  order.mechanicName ?? t('planner.unassigned.noMechanic'),
                  order.scheduledStartAt
                    ? formatDateTime(order.scheduledStartAt, { timeZone: timezone })
                    : t('planner.unassigned.noSlot'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="max-md:min-h-11"
              aria-label={t(order.status === 'IN_PROGRESS' && !order.carWithCustomer ? 'planner.unassigned.assignBayFor' : 'planner.unassigned.scheduleFor', {
                orderNumber: order.orderNumber,
              })}
              onClick={() => onSchedule(order)}
            >
              <CalendarPlus className="h-4 w-4" aria-hidden />
              {t(order.status === 'IN_PROGRESS' && !order.carWithCustomer ? 'planner.unassigned.assignBay' : 'planner.unassigned.schedule')}
            </Button>
          </li>
        ))}
      </ul>
      {total > orders.length && (
        <Link
          to={serviceAdvisor ? `/workshop/orders?filter_serviceAdvisorId=${encodeURIComponent(serviceAdvisor)}` : '/workshop/orders'}
          data-testid="planner-unassigned-show-all"
          className="mt-1 inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0"
        >
          {t('planner.unassigned.showAll')}
        </Link>
      )}
    </section>
  )
}
