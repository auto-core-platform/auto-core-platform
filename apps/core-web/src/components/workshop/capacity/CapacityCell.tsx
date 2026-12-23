import { useContext } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityCell, WorkshopCapacityOrder } from '@/api/workshop'
import { cn } from '@/lib/utils'
import { i18n } from '@/lib/i18n'
import { describeCellHours, formatHours } from '@/features/workshop/capacity/capacity-format'
import { formatDateLabel } from '@/features/workshop/planner/planner-time'
import { CapacityPlanSwitchContext } from '@/features/workshop/capacity/capacity-plan-switch'
import {
  buildCapacityCellPlannerHref,
  type CapacityMoveOptions,
  type CapacityMoveRequest,
  type CapacitySpaceHint,
} from '@/features/workshop/capacity/capacity-move'
import { CapacityMoveMenu } from './CapacityMoveMenu'
import { CapacityOrderList } from './CapacityOrderList'

type CapacityCellProps = {
  cell: WorkshopCapacityCell
  bayName: string
  timezone: string
  /** Deactivated bay: orders only, no capacity or free-hours status. */
  inactive?: boolean
  /** Day before today: muted, no free-hours status (booked hours only). */
  isPast?: boolean
  bayId?: string
  /** Free hours on other bays the same day, shown on overbooked cells. */
  space?: CapacitySpaceHint[]
  moveOptionsFor?: (order: WorkshopCapacityOrder) => CapacityMoveOptions
  movingId?: string | null
  onMove?: (request: CapacityMoveRequest) => void
}

/** An overbooked bay can still have free time on other hours of the day (AUT-3824). */
function CapacityOverbookedFreeLine({ cell }: { cell: WorkshopCapacityCell }) {
  if (!cell.isOverbooked || cell.freeHours <= 0) return null
  return (
    <p className="text-xs font-medium text-muted-foreground">
      {i18n.t('capacity.cell.free', { ns: 'workshop', hours: formatHours(cell.freeHours) })}
    </p>
  )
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
      <CapacityOverbookedFreeLine cell={cell} />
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
  if (cell.bookedHours <= 0) return null
  return (
    <p className="text-xs font-medium text-muted-foreground">
      {i18n.t('capacity.cell.dayOccupied', { ns: 'workshop', hours: formatHours(cell.bookedHours) })}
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

function CapacityMoveAction({ order, props }: { order: WorkshopCapacityOrder; props: CapacityCellProps }) {
  const { cell, timezone, moveOptionsFor, movingId, onMove } = props
  if (!onMove || !moveOptionsFor || order.status !== 'SCHEDULED' || order.occupancyKind === 'ONLINE_HOLD') return null
  return (
    <CapacityMoveMenu
      orderId={order.orderId}
      orderNumber={order.orderNumber}
      date={cell.date}
      timezone={timezone}
      options={moveOptionsFor(order)}
      carriedOver={!!order.carriedOverFrom}
      disabled={movingId === order.orderId}
      onMove={onMove}
    />
  )
}

const PLAN_CLASS =
  'mt-auto flex min-h-11 items-center justify-center rounded-md border border-dashed border-border px-2 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8'

/** A link to the planner; in the view of another site a button that asks to switch there first (AUT-3823). */
function CapacityCellPlanLink({ cell, bayId, bayName, timezone }: { cell: WorkshopCapacityCell; bayId: string; bayName: string; timezone: string }) {
  const { t } = useTranslation('workshop')
  const askSwitch = useContext(CapacityPlanSwitchContext)
  const href = buildCapacityCellPlannerHref(cell.date, bayId)
  const label = t('capacity.cell.planAria', { bay: bayName, date: formatDateLabel(cell.date, timezone) })
  if (askSwitch) {
    return (
      <button type="button" aria-label={label} aria-haspopup="dialog" className={PLAN_CLASS} onClick={() => askSwitch(href)}>
        {t('capacity.cell.plan')}
      </button>
    )
  }
  return (
    <Link to={href} aria-label={label} className={PLAN_CLASS}>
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

export function CapacityCell(props: CapacityCellProps) {
  const { cell, bayName, timezone, bayId, space } = props
  const inactive = !!props.inactive
  const isPast = !!props.isPast
  const isClosed = cell.capacityHours === 0 && cell.orders.length === 0
  const isClosedConflict = !isPast && !inactive && cell.capacityHours === 0 && cell.orders.length > 0
  const isAlert = !isPast && (cell.isOverbooked || isClosedConflict)
  const canPlan = !isPast && !inactive && !!bayId && cell.freeHours > 0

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
      {cell.isOverbooked && !isPast ? <CapacitySpaceHintLine space={space ?? []} /> : null}
      <CapacityOrderList
        orders={cell.orders}
        timezone={timezone}
        renderAction={(order) => <CapacityMoveAction order={order} props={props} />}
      />
      {canPlan && bayId ? <CapacityCellPlanLink cell={cell} bayId={bayId} bayName={bayName} timezone={timezone} /> : null}
    </div>
  )
}
