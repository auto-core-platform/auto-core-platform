import type { WorkshopCapacityCell } from '@/api/workshop'
import { cn } from '@/lib/utils'
import { i18n } from '@/lib/i18n'
import { describeCellHours, formatHours } from '@/features/workshop/capacity/capacity-format'
import { CapacityOrderChip } from './CapacityOrderChip'

type CapacityCellProps = {
  cell: WorkshopCapacityCell
  bayName: string
  timezone: string
  /** Deactivated bay: orders only, no capacity or free-hours status. */
  inactive?: boolean
  /** Day before today: muted, no free-hours status (booked hours only). */
  isPast?: boolean
}

function CapacityCellStatus({
  cell,
  bayName,
  isAlert,
}: {
  cell: WorkshopCapacityCell
  bayName: string
  isAlert: boolean
}) {
  const fillPercent =
    cell.capacityHours > 0 ? Math.min(100, (cell.bookedHours / cell.capacityHours) * 100) : 0

  return (
    <>
      <p
        className={cn(
          'text-xs font-medium',
          isAlert ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {describeCellHours(cell, cell.orders.length)}
      </p>
      {cell.capacityHours > 0 ? (
        <div
          role="meter"
          aria-label={i18n.t('capacity.cell.meterLabel', { ns: 'workshop', bay: bayName })}
          aria-valuemin={0}
          aria-valuemax={cell.capacityHours}
          aria-valuenow={cell.bookedHours}
          aria-valuetext={i18n.t('capacity.cell.meterValue', {
            ns: 'workshop',
            booked: formatHours(cell.bookedHours),
            capacity: formatHours(cell.capacityHours),
          })}
          className="h-1.5 w-full overflow-hidden rounded-full bg-border"
        >
          <div
            className={cn('h-full rounded-full', cell.isOverbooked ? 'bg-destructive' : 'bg-success')}
            style={{ width: `${fillPercent}%` }}
          />
        </div>
      ) : null}
    </>
  )
}

function CapacityPastStatus({ cell }: { cell: WorkshopCapacityCell }) {
  return (
    <p className="text-xs font-medium text-muted-foreground">
      {cell.bookedHours > 0
        ? i18n.t('capacity.weekGrid.dayBooked', { ns: 'workshop', hours: formatHours(cell.bookedHours) })
        : i18n.t('capacity.cell.past', { ns: 'workshop' })}
    </p>
  )
}

function cellSurfaceClass(isAlert: boolean, isClosed: boolean): string {
  if (isAlert) return 'border-destructive/40 bg-destructive/10'
  return isClosed ? 'border-border bg-muted/50' : 'border-border bg-card'
}

function CapacityCellHeader({
  cell,
  bayName,
  inactive,
  isPast,
  isAlert,
}: {
  cell: WorkshopCapacityCell
  bayName: string
  inactive: boolean
  isPast: boolean
  isAlert: boolean
}) {
  if (inactive) return null
  if (isPast) return <CapacityPastStatus cell={cell} />
  return <CapacityCellStatus cell={cell} bayName={bayName} isAlert={isAlert} />
}

export function CapacityCell({ cell, bayName, timezone, inactive = false, isPast = false }: CapacityCellProps) {
  const isClosed = cell.capacityHours === 0 && cell.orders.length === 0
  const isClosedConflict = !isPast && !inactive && cell.capacityHours === 0 && cell.orders.length > 0
  const isAlert = !isPast && (cell.isOverbooked || isClosedConflict)

  return (
    <div
      data-overbooked={cell.isOverbooked ? 'true' : 'false'}
      data-closed-conflict={isClosedConflict ? 'true' : 'false'}
      data-past={isPast ? 'true' : 'false'}
      className={cn(
        isPast && 'opacity-60',
        'flex h-full min-h-28 flex-col gap-2 rounded-md border p-1.5',
        cellSurfaceClass(isAlert, isClosed),
      )}
    >
      <CapacityCellHeader cell={cell} bayName={bayName} inactive={inactive} isPast={isPast} isAlert={isAlert} />
      {cell.orders.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {cell.orders.map((order) => (
            <li key={order.orderId}>
              <CapacityOrderChip order={order} timezone={timezone} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
