import * as React from 'react'
import { Link } from 'react-router-dom'
import { MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityOrder } from '@/api/workshop'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { StatusBadge } from '@/components/status/StatusBadge'
import { CapacityReadOnlyContext } from '@/features/workshop/capacity/capacity-read-only'
import { formatChipTime, formatHours, isFinishedCapacityOrder } from '@/features/workshop/capacity/capacity-format'
import { mechanicInitials } from '@/features/workshop/planner/planner-mechanic-rows'
import { formatIsoDateOnly } from '@/lib/format'
import { cn } from '@/lib/utils'
import { CapacityNotInformed } from './CapacityNotInformed'

type CapacityOrderChipProps = {
  order: WorkshopCapacityOrder
  timezone: string
  /** Optional control in the footer row, next to the details button. */
  action?: React.ReactNode
}

export function CapacityOrderChip(props: CapacityOrderChipProps) {
  if (props.order.occupancyKind === 'ONLINE_HOLD') return <CapacityHoldChip order={props.order} timezone={props.timezone} />
  return <CapacityBookingChip {...props} />
}

/** AUT-2515: a verified online request holds the bay; no order behind it, so no link, details or move. */
function CapacityHoldChip({ order, timezone }: { order: WorkshopCapacityOrder; timezone: string }) {
  const { t } = useTranslation('workshop')
  const startsAt = formatChipTime(order.scheduledStartAt, timezone)
  return (
    <div title={startsAt ? t('capacity.chip.starts', { time: startsAt }) : undefined} className="rounded-md border border-border bg-card shadow-sm">
      <div className="flex flex-col gap-1 px-1.5 py-1.5 text-xs">
        <span data-testid="capacity-chip-online-hold" className="break-words font-medium text-foreground">
          {t('capacity.chip.onlineHold')}
        </span>
        <ChipWhen startsAt={startsAt} customerName={order.customerName} />
        <span className="tabular-nums text-muted-foreground">{formatHours(order.plannedLaborHours)}</span>
      </div>
    </div>
  )
}

function CapacityBookingChip({ order, timezone, action }: CapacityOrderChipProps) {
  const { t } = useTranslation('workshop')
  const readOnly = React.useContext(CapacityReadOnlyContext)
  const startsAt = formatChipTime(order.scheduledStartAt, timezone)
  const finished = isFinishedCapacityOrder(order)
  const title = useChipTitle(startsAt, finished)

  const carriedOverLabel = order.carriedOverFrom
    ? t(order.status === 'SCHEDULED' ? 'capacity.chip.overdueSince' : 'capacity.chip.occupiedSince', {
        date: formatIsoDateOnly(order.carriedOverFrom),
      })
    : null

  const content = (
    <>
      <ChipNumber orderNumber={order.orderNumber} finished={finished} />
      <ChipWhen startsAt={startsAt} customerName={order.customerName} />
      <span className="flex items-center justify-between gap-2 text-muted-foreground">
        <span className="break-words">{order.plate ?? t('capacity.chip.noPlate')}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{formatHours(order.plannedLaborHours)}</span>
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
      <ChipWho mechanicName={order.mechanicName} firstTask={order.taskTitles[0] ?? null} />
      <span className="flex flex-wrap items-center gap-1">
        <ChipStatus status={order.status} finished={finished} />
        {order.dayCount > 1 ? (
          <span className="whitespace-nowrap rounded-full border border-border px-1.5 text-xs tabular-nums text-muted-foreground">
            {t('capacity.chip.day', {
              index: order.dayIndex,
              count: order.dayCount,
            })}
          </span>
        ) : null}
      </span>
      {carriedOverLabel ? (
        <span data-testid="capacity-chip-carried-over" className="text-xs font-medium text-warning">
          {carriedOverLabel}
        </span>
      ) : null}
    </>
  )
  const bodyClass = 'flex flex-col gap-1 rounded-t-md px-1.5 pt-1.5 text-xs'

  return (
    <div data-finished={finished || undefined} className={chipFrameClass(finished, readOnly)}>
      {readOnly ? (
        <div title={title} className={bodyClass}>
          {content}
        </div>
      ) : (
        <Link
          to={`/workshop/orders/${order.orderId}`}
          title={title}
          className={`${bodyClass} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        >
          {content}
        </Link>
      )}
      <CapacityNotInformed order={order} />
      <div className="flex justify-end">
        <CapacityChipDetails order={order} startsAt={startsAt} />
        {action}
      </div>
    </div>
  )
}

/** Start time; an open order without one is already on the floor. */
function useChipTitle(startsAt: string | null, finished: boolean): string | undefined {
  const { t } = useTranslation('workshop')
  if (startsAt) return t('capacity.chip.starts', { time: startsAt })
  return finished ? undefined : t('capacity.chip.onFloor')
}

/** AUT-3827: a finished order is still booked, but shown muted. */
function chipFrameClass(finished: boolean, readOnly: boolean): string {
  return cn(
    'rounded-md border border-border',
    finished ? 'bg-muted/50' : 'bg-card shadow-sm',
    !readOnly && 'transition hover:border-muted-foreground/40 hover:shadow',
  )
}

function ChipNumber({ orderNumber, finished }: { orderNumber: string; finished: boolean }) {
  return (
    <span className={cn('break-all font-medium', finished ? 'text-muted-foreground' : 'text-foreground')}>
      {orderNumber}
    </span>
  )
}

function ChipStatus({ status, finished }: { status: string; finished: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <StatusBadge
      status={status}
      label={finished ? t('capacity.chip.done') : undefined}
      className={cn('whitespace-nowrap', finished && 'border-border bg-muted text-muted-foreground')}
    />
  )
}

function ChipWhen({ startsAt, customerName }: { startsAt: string | null; customerName: string | null }) {
  return (
    <span data-testid="capacity-chip-meta" className="flex flex-wrap items-center gap-x-1 text-foreground">
      <span className="shrink-0 tabular-nums font-medium">{startsAt ?? '–'}</span>
      {customerName ? (
        <span className="min-w-0 max-w-full truncate" data-testid="capacity-chip-customer">
          {customerName}
        </span>
      ) : null}
    </span>
  )
}

function ChipWho({ mechanicName, firstTask }: { mechanicName: string | null; firstTask: string | null }) {
  if (!mechanicName && !firstTask) return null
  return (
    <span className="flex items-center gap-1 text-muted-foreground">
      {mechanicName ? (
        <span
          data-testid="capacity-chip-mechanic"
          title={mechanicName}
          className="shrink-0 rounded bg-muted px-1 font-medium text-foreground"
        >
          {mechanicInitials(mechanicName)}
        </span>
      ) : null}
      {firstTask ? (
        <span className="min-w-0 truncate" data-testid="capacity-chip-task">
          {firstTask}
        </span>
      ) : null}
    </span>
  )
}

function CapacityChipDetails({ order, startsAt }: { order: WorkshopCapacityOrder; startsAt: string | null }) {
  const { t } = useTranslation('workshop')
  const rows: [string, string | null][] = [
    [t('capacity.chip.details.start'), startsAt],
    [t('capacity.chip.details.customer'), order.customerName],
    [t('capacity.chip.details.vehicle'), [order.vehicleLabel, order.plate].filter(Boolean).join(' · ') || null],
    [t('capacity.chip.details.mechanic'), order.mechanicName],
  ]
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="capacity-chip-details-trigger"
          aria-label={t('capacity.chip.details.open', {
            order: order.orderNumber,
          })}
          className="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3 text-xs" data-testid="capacity-chip-details">
        <p className="mb-2 font-medium text-foreground">{order.orderNumber}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {rows.map(([label, value]) => (
            <React.Fragment key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words text-foreground">{value ?? '–'}</dd>
            </React.Fragment>
          ))}
        </dl>
        <p className="mb-1 mt-2 text-muted-foreground">{t('capacity.chip.details.tasks')}</p>
        {order.taskTitles.length ? (
          <ul className="list-disc pl-4 text-foreground">
            {order.taskTitles.map((task, index) => (
              <li key={`${index}-${task}`}>{task}</li>
            ))}
          </ul>
        ) : (
          <p className="text-foreground">{t('capacity.chip.details.noTasks')}</p>
        )}
      </PopoverContent>
    </Popover>
  )
}
