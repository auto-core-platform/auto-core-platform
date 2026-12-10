import * as React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityOrder } from '@/api/workshop'
import { StatusBadge } from '@/components/status/StatusBadge'
import { CapacityReadOnlyContext } from '@/features/workshop/capacity/capacity-read-only'
import { formatChipTime, formatHours } from '@/features/workshop/capacity/capacity-format'
import { formatIsoDateOnly } from '@/lib/format'

type CapacityOrderChipProps = {
  order: WorkshopCapacityOrder
  timezone: string
}

export function CapacityOrderChip({ order, timezone }: CapacityOrderChipProps) {
  const { t } = useTranslation('workshop')
  const readOnly = React.useContext(CapacityReadOnlyContext)
  const startsAt = formatChipTime(order.scheduledStartAt, timezone)
  const title = startsAt
    ? t('capacity.chip.starts', { time: startsAt })
    : t('capacity.chip.onFloor')

  const carriedOverLabel = order.carriedOverFrom
    ? t(order.status === 'SCHEDULED' ? 'capacity.chip.overdueSince' : 'capacity.chip.occupiedSince', {
        date: formatIsoDateOnly(order.carriedOverFrom),
      })
    : null

  const content = (
    <>
      <span className="break-all font-medium text-foreground">{order.orderNumber}</span>
      <span className="flex items-center justify-between gap-2 text-muted-foreground">
        <span className="break-words">{order.plate ?? t('capacity.chip.noPlate')}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {formatHours(order.plannedLaborHours)}
        </span>
      </span>
      {order.plannedHoursSource === 'APPOINTMENT' ? (
        <span
          data-testid="capacity-chip-appointment-hours"
          title={t('capacity.chip.noLaborTime')}
          className="w-fit max-w-full truncate rounded-full border border-warning px-1.5 text-xs font-medium text-warning"
        >
          {t('capacity.chip.hoursAppointment')}
        </span>
      ) : null}
      <span className="flex flex-wrap items-center gap-1">
        <StatusBadge status={order.status} className="whitespace-nowrap" />
        {order.dayCount > 1 ? (
          <span className="whitespace-nowrap rounded-full border border-border px-1.5 text-xs tabular-nums text-muted-foreground">
            {t('capacity.chip.day', { index: order.dayIndex, count: order.dayCount })}
          </span>
        ) : null}
      </span>
      {carriedOverLabel ? (
        <span
          data-testid="capacity-chip-carried-over"
          className="text-xs font-medium text-warning"
        >
          {carriedOverLabel}
        </span>
      ) : null}
    </>
  )
  const chipClass =
    'flex flex-col gap-1 rounded-md border border-border bg-card px-2 py-1.5 text-xs shadow-sm'

  if (readOnly) {
    return (
      <div title={title} className={chipClass}>
        {content}
      </div>
    )
  }
  return (
    <Link
      to={`/workshop/orders/${order.orderId}`}
      title={title}
      className={`${chipClass} transition hover:border-muted-foreground/40 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
    >
      {content}
    </Link>
  )
}
