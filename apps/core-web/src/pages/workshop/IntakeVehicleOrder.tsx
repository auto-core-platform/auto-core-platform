import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/format'
import { useStatusLabel } from '@/lib/i18n/enum-labels'
import type { WorkshopSearchResponse } from '@/api/types'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { IntakeWriteGate } from './IntakeWriteGate'

export type IntakeActiveOrder = NonNullable<
  WorkshopSearchResponse['data']['vehicles'][number]['active_order']
>

export function isScheduledOrder(order: IntakeActiveOrder | null | undefined): boolean {
  return order?.status === 'SCHEDULED'
}

/** AUT-1954: "Termin 07.12.2026, 08:00 · WO-1" or "Annahme seit … · WO-9". */
function useActiveOrderText(order: IntakeActiveOrder): string {
  const { t } = useTranslation('workshop')
  const statusLabel = useStatusLabel(order.status)
  const scheduled = isScheduledOrder(order)
  const when = formatDateTime(scheduled ? order.scheduled_start_at : order.updated_at)
  return scheduled
    ? t('intakeDashboard.orderScheduled', { when, orderNumber: order.order_number })
    : t('intakeDashboard.orderActive', { status: statusLabel, when, orderNumber: order.order_number })
}

function IntakeActiveOrderLine({ order, linked }: { order: IntakeActiveOrder; linked: boolean }) {
  const text = useActiveOrderText(order)
  return (
    <div className="mt-1 text-sm font-medium" data-testid="intake-active-order">
      {linked ? (
        <Link to={`/workshop/orders/${order.id}`} className="inline-flex min-h-11 items-center underline">
          {text}
        </Link>
      ) : (
        text
      )}
    </div>
  )
}

/** AUT-4395: every open order of the vehicle; with more than one, each line opens its order. */
export function IntakeActiveOrderLines({ orders }: { orders: IntakeActiveOrder[] | undefined }) {
  return orders?.map((order) => <IntakeActiveOrderLine key={order.id} order={order} linked={orders.length > 1} />)
}

interface IntakeVehicleActionProps {
  order: IntakeActiveOrder | null
  canCreateOrder: boolean
  disabled?: boolean
  idleLabel: string
  variant?: 'default' | 'outline'
  className?: string
  actionId?: string
  onStart: () => void
}

/** Main action per state: accept the appointment, open the live order, else start a service. */
export function IntakeVehicleAction({
  order,
  canCreateOrder,
  disabled,
  idleLabel,
  variant,
  className,
  actionId = ENTITY_ACTION_IDS.vehicleStartService,
  onStart,
}: IntakeVehicleActionProps) {
  const { t } = useTranslation('workshop')
  const buttonClass = `max-md:min-h-11 ${className ?? ''}`
  if (order && !isScheduledOrder(order)) {
    return (
      <Button size="sm" variant={variant} className={buttonClass} asChild>
        <Link to={`/workshop/orders/${order.id}`}>{t('intakeDashboard.openOrder')}</Link>
      </Button>
    )
  }
  return (
    <IntakeWriteGate allowed={canCreateOrder}>
      <Button data-action-id={actionId} size="sm" variant={variant} className={buttonClass} onClick={onStart} disabled={disabled}>
        {order ? null : <Wrench className="mr-2 h-3 w-3" />}
        {order ? t('intakeDashboard.acceptAppointment') : idleLabel}
      </Button>
    </IntakeWriteGate>
  )
}
