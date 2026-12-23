import * as React from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { BoardCompletedOrder } from '@/api/workshop'
import { useAccess } from '@/access/use-access'
import { useVehicleHandover } from '@/components/workshop/use-vehicle-handover'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createWorkOrderHandoverActions,
  type WorkOrderHandoverActionContext,
} from '@/features/actions/work-order-handover-actions'
import { InfoHint } from '@/components/ui/info-hint'
import { PickupPromise } from '@/components/workshop/PickupPromise'
import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { formatCustomerName } from '@/lib/format-customer-name'
import { workshopBoardColumnClassName } from './workshop-board-column-styles'
import { formatBoardCompletedAt } from './workshop-board-schedule'

function customerName(order: BoardCompletedOrder): string | null {
  return formatCustomerName(order.customer) || null
}

/** "Done – ready for pickup": finished cars not handed over yet. Not a drop target and not draggable. */
export function WorkshopBoardCompletedSection({
  orders,
}: {
  orders: BoardCompletedOrder[]
}) {
  const { t } = useTranslation('workshop')
  const [nowMs] = React.useState(() => Date.now())
  const access = useAccess()
  const navigate = useNavigate()
  const { mutate: handOver, isPending, variables } = useVehicleHandover()
  const handoverAction = React.useMemo(() => createWorkOrderHandoverActions(t)[0], [t])
  const handoverContext = React.useMemo<WorkOrderHandoverActionContext>(
    () => ({
      navigate,
      page: {
        handOver: (orderId) => {
          const order = orders.find((candidate) => candidate.id === orderId)
          if (!order) return
          handOver({ orderId, orderStatus: order.status, vehicleLabel: order.vehicle.plate || formatVehicleLabel(order.vehicle) })
        },
      },
    }),
    [navigate, handOver, orders],
  )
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
                {joinLabelParts([order.vehicle.plate ? formatVehicleLabel(order.vehicle) : '', order.orderNumber, name])}
              </p>
              {readyLabel && <p className="text-xs text-foreground mt-1">{readyLabel}</p>}
              <PickupPromise status="COMPLETED" pickupPromisedAt={order.pickupPromisedAt} />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Link
                  to={`/workshop/orders/${order.id}`}
                  aria-label={t('board.completed.openOrder', { orderNumber: order.orderNumber })}
                  className="inline-flex min-h-11 items-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t('board.completed.open')}
                </Link>
                <RegistryActionButton
                  action={handoverAction}
                  record={{ orderId: order.id, orderStatus: order.status, handedOverAt: null }}
                  runContext={handoverContext}
                  access={access}
                  loading={isPending && variables?.orderId === order.id}
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                />
              </div>
              <p className="mt-1 text-xs text-muted-foreground" data-testid={`board-completed-invoice-${order.id}`}>
                {t(`board.completed.invoice.${order.invoiceState}`)}
              </p>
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
