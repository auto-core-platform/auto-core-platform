import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityCell } from '@/api/workshop'
import { cn } from '@/lib/utils'
import { i18n } from '@/lib/i18n'
import { describeCellHours, formatHours } from '@/features/workshop/capacity/capacity-format'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { Link } from 'react-router-dom'
import { buildCapacityCellPlannerHref, type CapacitySpaceHint } from '@/features/workshop/capacity/capacity-move'
import { CapacityOrderChip } from './CapacityOrderChip'
import { CapacityMoveMenu } from './CapacityMoveMenu'
import type { CapacityMoveOptions, CapacityMoveRequest } from '@/features/workshop/capacity/capacity-move'

type CapacityCellProps = {
  cell: WorkshopCapacityCell
  bayName: string
  timezone: string
  /** Deactivated bay: orders only, no capacity or free-hours status. */
  inactive?: boolean
  bayId?: string
  /** Free hours on other bays the same day, shown on overbooked cells. */
  space?: CapacitySpaceHint[]
  moveOptions?: CapacityMoveOptions
  movingId?: string | null
  onMove?: (request: CapacityMoveRequest) => void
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

type CapacityCellOrdersProps = Pick<CapacityCellProps, 'cell' | 'timezone' | 'moveOptions' | 'movingId' | 'onMove'>

function CapacityCellOrders({ cell, timezone, moveOptions, movingId = null, onMove }: CapacityCellOrdersProps) {
  if (cell.orders.length === 0) return null
  return (
    <ul className="flex flex-col gap-1.5">
      {cell.orders.map((order) => (
        <li key={order.orderId} className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <CapacityOrderChip order={order} timezone={timezone} />
          </div>
          {onMove && moveOptions && order.status === 'SCHEDULED' ? (
            <CapacityMoveMenu
              orderId={order.orderId}
              orderNumber={order.orderNumber}
              date={cell.date}
              timezone={timezone}
              options={moveOptions}
              carriedOver={!!order.carriedOverFrom}
              disabled={movingId === order.orderId}
              onMove={onMove}
            />
          ) : null}
        </li>
      ))}
    </ul>
  )
}

function CapacityCellPlanLink({ cell, bayId, bayName, timezone }: { cell: WorkshopCapacityCell; bayId: string; bayName: string; timezone: string }) {
  const { t } = useTranslation('workshop')
  return (
    <Link
      to={buildCapacityCellPlannerHref(cell.date, bayId)}
      aria-label={t('capacity.cell.planAria', { bay: bayName, date: formatDateLabel(cell.date, timezone) })}
      className="mt-auto flex min-h-11 items-center justify-center rounded-md border border-dashed border-border px-2 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8"
    >
      {t('capacity.cell.plan')}
    </Link>
  )
}

function CapacitySpaceHintLine({ space }: { space: CapacitySpaceHint[] }) {
  const { t } = useTranslation('workshop')
  if (space.length === 0) return null
  return (
    <p data-testid="capacity-space-hint" className="text-xs text-muted-foreground">
      {t('capacity.cell.spaceHint', { bays: space.map((entry) => `${entry.name} (${entry.hours})`).join(', ') })}
    </p>
  )
}

function describeCellState(cell: WorkshopCapacityCell, inactive: boolean, bayId: string | undefined) {
  const isClosedConflict = !inactive && cell.capacityHours === 0 && cell.orders.length > 0
  return {
    isClosedConflict,
    isAlert: cell.isOverbooked || isClosedConflict,
    isClosed: cell.capacityHours === 0 && cell.orders.length === 0,
    canPlan: !inactive && !!bayId && cell.capacityHours > 0 && !cell.isOverbooked,
  }
}

export function CapacityCell(props: CapacityCellProps) {
  const { cell, bayName, timezone, inactive, bayId, space, moveOptions, movingId, onMove } = props
  const state = describeCellState(cell, !!inactive, bayId)

  return (
    <div
      data-overbooked={cell.isOverbooked ? 'true' : 'false'}
      data-closed-conflict={state.isClosedConflict ? 'true' : 'false'}
      className={cn(
        'flex h-full min-h-28 flex-col gap-2 rounded-md border p-1.5',
        state.isAlert
          ? 'border-destructive/40 bg-destructive/10'
          : state.isClosed
            ? 'border-border bg-muted/50'
            : 'border-border bg-card',
      )}
    >
      {inactive ? null : <CapacityCellStatus cell={cell} bayName={bayName} isAlert={state.isAlert} />}
      {cell.isOverbooked ? <CapacitySpaceHintLine space={space ?? []} /> : null}
      <CapacityCellOrders cell={cell} timezone={timezone} moveOptions={moveOptions} movingId={movingId} onMove={onMove} />
      {state.canPlan && bayId ? <CapacityCellPlanLink cell={cell} bayId={bayId} bayName={bayName} timezone={timezone} /> : null}
    </div>
  )
}
