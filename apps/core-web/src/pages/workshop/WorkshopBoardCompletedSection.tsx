import * as React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { BoardCompletedOrder } from '@/api/workshop'
import { InfoHint } from '@/components/ui/info-hint'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { workshopBoardColumnClassName } from './workshop-board-column-styles'
import { formatBoardCompletedAt } from './workshop-board-schedule'

function customerName(order: BoardCompletedOrder): string | null {
  const customer = order.customer
  if (!customer) return null
  if (customer.type === 'COMPANY' && customer.companyName) return customer.companyName
  return `${customer.firstName ?? ''} ${customer.lastName ?? ''}`.trim() || null
}

/** "Done – ready for pickup": completed, uninvoiced orders. Not a drop target and not draggable. */
export function WorkshopBoardCompletedSection({
  orders,
}: {
  orders: BoardCompletedOrder[]
}) {
  const { t } = useTranslation('workshop')
  const [nowMs] = React.useState(() => Date.now())
  return (
    <div data-testid="board-column-completed" className={workshopBoardColumnClassName}>
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-border">
        <span className="text-sm font-semibold text-foreground">{t('board.completed.title')}</span>
        <InfoHint label={t('board.completed.hintAria')} side="bottom">
          {t('board.completed.info')}
        </InfoHint>
        <span className="text-xs font-medium rounded-full bg-border text-muted-foreground px-2 py-0.5 tabular-nums">
          {orders.length}
        </span>
      </div>
      <div className="flex flex-col gap-2 p-2 min-h-24">
        {orders.map((order) => {
          const stamp = formatBoardCompletedAt(order.completedAt, nowMs)
          const readyLabel = stamp
            ? stamp.day
              ? t('board.completed.readyOn', { date: stamp.day, time: stamp.time })
              : t('board.completed.readyAt', { time: stamp.time })
            : null
          const name = customerName(order)
          return (
            <div
              key={order.id}
              data-testid={`board-completed-card-${order.id}`}
              className="rounded-md border border-border border-l-4 border-l-success bg-card p-3 text-sm"
            >
              <p className="font-medium text-foreground break-words">
                {order.vehicle.plate ?? formatVehicleLabel(order.vehicle)}
              </p>
              <p className="text-xs text-muted-foreground break-words">
                {order.vehicle.plate ? `${formatVehicleLabel(order.vehicle)} · ` : ''}
                {order.orderNumber}
                {name ? ` · ${name}` : ''}
              </p>
              {readyLabel && <p className="text-xs text-foreground mt-1">{readyLabel}</p>}
              <Link
                to={`/workshop/orders/${order.id}`}
                aria-label={t('board.completed.openOrder', { orderNumber: order.orderNumber })}
                className="mt-2 inline-flex min-h-11 items-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t('board.completed.open')}
              </Link>
            </div>
          )
        })}
        {orders.length === 0 && (
          <p className="text-xs text-muted-foreground text-center mt-4">{t('board.completed.emptyTitle')}</p>
        )}
      </div>
    </div>
  )
}
