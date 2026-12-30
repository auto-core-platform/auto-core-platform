import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import * as React from 'react'
import { useDraggable } from '@dnd-kit/core'
import type { Transform } from '@dnd-kit/utilities'
import { CSS } from '@dnd-kit/utilities'
import { BellRing, Hourglass, TriangleAlert, UserX } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { PlannerBooking } from '@/api/workshop'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useStatusLabel } from '@/lib/i18n/enum-labels'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { formatIsoDateOnly, formatIsoDateTimeInZone, formatTimeInZone } from '@/lib/format'
import { formatDateTime } from '@/lib/format/display'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
import { cn } from '@/lib/utils'
import { PlannerBookingMenu } from './PlannerBookingMenu'
import { PlannerBookingPeek } from './PlannerBookingPeek'
import { PlannerMechanicContext } from './planner-mechanic-context'
import { PlannerExtendContext, hasExtendTrigger } from './planner-extend'
import { PlannerAffectedFocusContext, PlannerAwayOrdersContext, PlannerHighlightContext, PlannerPendingMovesContext } from './planner-pending-moves'
import { PlannerTyreChip } from './PlannerTyreChip'
import { isNoShow } from '@/features/workshop/no-show/no-show'
import { useNowMinute } from '@/pages/workshop/useNowMinute'
import { isPlannerDragReschedulable } from '@/features/workshop/planner/planner-drag-reschedule'
import { awayDayKey } from '@/features/workshop/planner/planner-away'
import { bookingDayPart } from '@/features/workshop/planner/planner-multiday'
import { type HoursConflict } from '@/features/workshop/planner/planner-hours'
import { mechanicInitials } from '@/features/workshop/planner/planner-mechanic-rows'

interface PlannerBookingBlockProps {
  booking: PlannerBooking
  style?: React.CSSProperties
  isDragging?: boolean
  /** Booked on a closed day or outside opening hours (AUT-2137). */
  conflict?: HoursConflict | null
  targetLabel?: string | null
  /** Planner timezone, used for the peek times. */
  timezone: string
  /** Drag overlay only: the drop window is already taken by another order (AUT-2065). */
  blockedLabel?: string | null
  week?: { date: string; timezone: string }
  /** Day view: the shown date (week cards carry it in `week`). */
  date?: string
  /** Mechanic rows: moving between cells is not a bay move, so the card stays put. */
  noDrag?: boolean
}

/** Week cards: two letters next to the dot so the status is readable without colour (AUT-2086). */
function StatusAbbreviation({ status, label: override }: { status: string; label?: string }) {
  const statusLabel = useStatusLabel(status)
  const label = override ?? statusLabel
  return (
    <span aria-hidden="true" data-testid="planner-status-abbr" className="ml-auto text-xs font-semibold leading-none">
      {label.slice(0, 2)}
    </span>
  )
}

function BookingStatus({
  booking,
  compact,
  showMenu,
}: {
  booking: PlannerBooking
  compact: boolean
  showMenu: boolean
}) {
  const { t } = useTranslation('workshop')
  const noShow = isNoShow(booking, useNowMinute())
  const status = noShow ? 'NO_SHOW' : booking.status
  const label = noShow ? t('orderCard.noShow') : undefined
  return (
    <div className="flex items-center justify-between gap-1">
      {compact && <StatusAbbreviation status={status} label={label} />}
      <StatusBadge status={status} label={label} compact={compact} className={compact ? undefined : 'px-1.5'} />
      {showMenu && !compact && (
        // Day cards: bottom-right corner, away from the card centre (a touch tap there must still open the order).
        <div className="absolute right-3 bottom-3">
          <PlannerBookingMenu booking={booking} />
        </div>
      )}
      {showMenu && compact && <PlannerBookingMenu booking={booking} />}
    </div>
  )
}

function ConflictNote({ conflict }: { conflict: HoursConflict | null }) {
  const { t } = useTranslation('workshop')
  if (!conflict) return null
  const label =
    conflict.kind === 'OUTSIDE_HOURS'
      ? t('planner.grid.conflict')
      : conflict.holidayName
        ? t('planner.grid.conflictHoliday', { name: conflict.holidayName })
        : t('planner.grid.conflictClosed')
  return (
    <p data-testid="planner-booking-conflict" className="flex max-w-full items-center gap-1 truncate font-medium text-destructive">
      <TriangleAlert aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </p>
  )
}

function MechanicAwayMarker() {
  const { t } = useTranslation('workshop')
  return (
    <p className="flex max-w-full items-center gap-1 font-medium text-destructive">
      <UserX className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{t('planner.grid.mechanicAway')}</span>
    </p>
  )
}

function CustomerNotInformedMarker({ show }: { show: boolean }) {
  const { t } = useTranslation('workshop')
  if (!show) return null
  return (
    <p
      data-testid="planner-booking-customer-not-informed"
      title={t('planner.grid.customerNotInformedTitle')}
      className="flex max-w-full items-center gap-1 font-medium text-warning"
    >
      <BellRing className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{t('planner.grid.customerNotInformed')}</span>
    </p>
  )
}

function CarWithCustomerMarker({ show }: { show: boolean }) {
  const { t } = useTranslation('workshop')
  if (!show) return null
  return (
    <p data-testid="planner-booking-car-with-customer" className="max-w-full truncate font-medium text-warning">
      {t('carAway.markShort')}
    </p>
  )
}

/** Running order past its planned end: it still holds its bay today (AUT-2409). */
function OverdueMarker({ booking, timezone }: { booking: PlannerBooking; timezone: string }) {
  const { t } = useTranslation('workshop')
  if (booking.occupancyKind !== 'OVERDUE_ON_FLOOR' || !booking.overdueSince) return null
  const date = formatIsoDateOnly(formatIsoDateTimeInZone(booking.overdueSince, timezone)?.slice(0, 10))
  return (
    <p data-testid="planner-booking-overdue" className="flex max-w-full items-center gap-1 font-medium text-warning">
      <Hourglass className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{t('planner.grid.overdueSince', { date })}</span>
    </p>
  )
}

function MechanicLine({ name, isAway }: { name?: string | null; isAway: boolean }) {
  if (isAway) return <MechanicAwayMarker />
  return name ? <p className="max-w-full truncate text-muted-foreground">{name}</p> : null
}

function MechanicInitialsChip({ booking }: { booking: PlannerBooking }) {
  const initials = mechanicInitials(booking.mechanicName)
  if (!initials) return null
  return (
    <span
      title={booking.mechanicName ?? undefined}
      data-testid={`planner-mechanic-initials-${booking.orderId}`}
      className="shrink-0 rounded bg-muted px-1 text-xs font-semibold leading-4 text-muted-foreground"
    >
      {initials}
    </span>
  )
}

function OverlapMarker({ booking }: { booking: PlannerBooking }) {
  const { t } = useTranslation('workshop')
  const warning = booking.warnings?.[0]
  if (!warning) return null
  const text = t('planner.overlap.tooltip', {
    mechanic: warning.mechanicName,
    orders: booking.warnings?.map((entry) => entry.orderNumber).join(', '),
  })
  return (
    <span
      role="img"
      title={text}
      aria-label={text}
      data-testid={`planner-overlap-${booking.orderId}`}
      className="ml-auto shrink-0 text-warning"
    >
      <TriangleAlert className="size-3.5" aria-hidden />
    </span>
  )
}

function DayPartChip({ booking, date, timezone }: { booking: PlannerBooking; date?: string; timezone: string }) {
  const { t } = useTranslation('workshop')
  const part = date ? bookingDayPart(booking, date, timezone) : null
  if (!part) return null
  return (
    <span
      data-testid="planner-booking-day-part"
      className="w-fit whitespace-nowrap rounded-full border border-border px-1.5 tabular-nums text-muted-foreground"
    >
      {t('planner.grid.dayOf', { index: part.index, count: part.count })}
    </span>
  )
}

/** Times of the part shown on this date: a multi-day card never shows the same clock time twice (AUT-2411). */
function dayPartTimes(booking: PlannerBooking, date: string, timezone: string): string {
  const part = bookingDayPart(booking, date, timezone)
  const start = formatTimeInZone(booking.scheduledStartAt, timezone)
  const end = formatTimeInZone(booking.scheduledEndAt, timezone)
  if (!part) return `${start}–${end}`
  if (part.startsToday) return `${start}–`
  return part.endsToday ? `–${end}` : ''
}

function WeekTimeRow({
  booking,
  timezone,
  date,
  status,
}: {
  booking: PlannerBooking
  timezone: string
  date: string
  status: React.ReactNode
}) {
  return (
    <div className="flex w-full items-center justify-between gap-1 whitespace-nowrap tabular-nums text-muted-foreground">
      <span>{dayPartTimes(booking, date, timezone)}</span>
      {status}
    </div>
  )
}

function DayStatusRow({
  status,
  chip,
  isMechanicAway,
}: {
  status: React.ReactNode
  chip: React.ReactNode
  isMechanicAway: boolean
}) {
  if (!isMechanicAway || !chip) return status
  return (
    <div className="flex max-w-full min-w-0 items-center gap-1">
      {status}
      <MechanicAwayMarker />
    </div>
  )
}

function cardTone(booking: PlannerBooking, isMechanicAway: boolean, isConflict: boolean) {
  if (isMechanicAway) return 'border-destructive bg-card text-foreground'
  if (booking.occupancyKind !== 'BOOKING') return 'border-warning/40 bg-warning/10 text-warning'
  if (isConflict) return 'border-destructive/50 bg-destructive/10 text-foreground'
  if (booking.warnings?.length) return 'border-warning/50 bg-card text-foreground'
  return 'border-border bg-card text-foreground'
}

/** AUT-4622: the work window stays on the card; the bring time, or a waiting customer, is named below the car. */
function BringNote({ booking, timezone }: { booking: PlannerBooking; timezone: string }) {
  const { t } = useTranslation('workshop')
  // A waiting customer has no bring time of their own, so both share one line.
  if (booking.customerWaits) {
    return (
      <p className="max-w-full truncate font-medium text-warning" data-testid={`planner-waits-${booking.orderId}`}>
        {t('bringTime.waits')}
      </p>
    )
  }
  if (!booking.bringAt) return null
  const sameDay = formatLocalDate(new Date(booking.bringAt), timezone) === formatLocalDate(new Date(booking.scheduledStartAt), timezone)
  const time = sameDay ? formatTimeInZone(booking.bringAt, timezone) : formatDateTime(booking.bringAt, { timeZone: timezone })
  return (
    <p className="max-w-full truncate font-medium tabular-nums" data-testid={`planner-bring-${booking.orderId}`}>
      {t(booking.keyDrop ? 'bringTime.cardDrop' : 'bringTime.card', { time })}
    </p>
  )
}

function BookingHeader({
  booking,
  timezone,
  isMoving,
  conflict,
  reserveTrigger,
  showInitials,
  children,
}: {
  booking: PlannerBooking
  timezone: string
  showInitials: boolean
  isMoving: boolean
  conflict: HoursConflict | null
  /** Day cards with the extend trigger keep its 44px top-right corner free (AUT-2073). */
  reserveTrigger: boolean
  children: React.ReactNode
}) {
  const model = formatVehicleLabel({ make: booking.vehicle.make, model: booking.vehicle.model })
  // Order, plate, conflict and status are at least 44px tall, so the tyre chip and mechanic
  // line below stay clear of the top-right extend trigger and keep their full width.
  return (
    <div className={cn('flex min-w-0 max-w-full flex-col', reserveTrigger && 'pr-11')}>
      <div className="flex max-w-full items-center gap-1">
        {isMoving && <Spinner className="size-2.5 shrink-0" />}
        <span className="block truncate font-medium">{booking.orderNumber}</span>
        {showInitials && <MechanicInitialsChip booking={booking} />}
        <OverlapMarker booking={booking} />
      </div>
      {booking.customer && <p className="max-w-full truncate font-medium">{booking.customer.displayName}</p>}
      <p className="max-w-full truncate text-muted-foreground">
        {booking.vehicle.plate && <span>{booking.vehicle.plate}</span>}
        {booking.vehicle.plate && model ? <span> · {model}</span> : model}
      </p>
      <BringNote booking={booking} timezone={timezone} />
      <ConflictNote conflict={conflict} />
      <CustomerNotInformedMarker show={booking.customerNotInformed === true} />
      <CarWithCustomerMarker show={booking.carWithCustomer === true} />
      {children}
    </div>
  )
}

function BookingDetails({
  booking,
  isMoving,
  isMechanicAway,
  conflict,
  week,
  date,
  reserveTrigger,
  showMenu,
  timezone,
}: {
  booking: PlannerBooking
  timezone: string
  isMoving: boolean
  isMechanicAway: boolean
  conflict: HoursConflict | null
  week: PlannerBookingBlockProps['week']
  date?: string
  reserveTrigger: boolean
  showMenu: boolean
}) {
  const chip = booking.tyreSets?.length ? <PlannerTyreChip booking={booking} /> : null
  const header = { booking, timezone, isMoving, conflict, reserveTrigger, showInitials: !!week }

  if (week) {
    return (
      <>
        <BookingHeader {...header}>
          <WeekTimeRow booking={booking} timezone={week.timezone} date={week.date} status={<BookingStatus booking={booking} compact showMenu={showMenu} />} />
        </BookingHeader>
        <DayPartChip booking={booking} date={week.date} timezone={week.timezone} />
        <OverdueMarker booking={booking} timezone={timezone} />
        {isMechanicAway && <MechanicAwayMarker />}
        {chip}
      </>
    )
  }
  const status = <BookingStatus booking={booking} compact={false} showMenu={showMenu} />
  return (
    <>
      <BookingHeader {...header}>
        <DayStatusRow status={status} chip={chip} isMechanicAway={isMechanicAway} />
      </BookingHeader>
      <DayPartChip booking={booking} date={date} timezone={timezone} />
      <OverdueMarker booking={booking} timezone={timezone} />
      {chip}
      {!chip && <MechanicLine name={booking.mechanicName} isAway={isMechanicAway} />}
    </>
  )
}

function overlayDragStyle(transform: Transform | null): React.CSSProperties | undefined {
  return transform ? { transform: CSS.Translate.toString(transform) } : undefined
}

type AffectedFocus = 'affected' | 'other' | undefined

/** Set only while the affected filter is on; the drag overlay keeps its normal look. */
function useAffectedFocus(orderId: string, isDragging: boolean): AffectedFocus {
  const focused = React.useContext(PlannerAffectedFocusContext)
  if (!focused || isDragging) return undefined
  return focused.has(orderId) ? 'affected' : 'other'
}

/** Shape cues, readable without colour: a heavy left bar for affected, a pale dashed fill for the rest (AUT-4138). */
const AFFECTED_FOCUS_CLASS = {
  affected: 'border-2 border-l-8 border-l-foreground',
  other: 'border-dashed border-muted-foreground bg-muted opacity-70',
}

function blockClassName(opts: {
  booking: PlannerBooking
  isDragging: boolean
  isDraggable: boolean
  isActive: boolean
  isMechanicAway: boolean
  conflict: HoursConflict | null
  isHighlighted: boolean
  focus: AffectedFocus
  week: PlannerBookingBlockProps['week']
}) {
  const { booking, isDragging, isDraggable, isActive, isMechanicAway, conflict, isHighlighted, focus, week } = opts
  const gridPosition = week ? 'relative min-h-11 w-full' : 'absolute h-26'
  return cn(
    'pointer-events-auto flex flex-col justify-center rounded-md border px-2 py-1 text-left text-xs shadow-sm',
    isDragging ? 'absolute inset-0 z-20 touch-none opacity-60' : `${gridPosition} z-10`,
    isActive && 'touch-none',
    !isDragging && isActive && 'opacity-40',
    cardTone(booking, isMechanicAway, !!conflict),
    focus && AFFECTED_FOCUS_CLASS[focus],
    isHighlighted && 'ring-2 ring-primary',
    isDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
  )
}

function DragTargetLabel({ isDragging, label, blockedLabel }: { isDragging: boolean; label?: string | null; blockedLabel?: string | null }) {
  if (!isDragging || !label) return null
  return (
    <>
      <p
        data-testid="planner-drag-target"
        className={`max-w-full truncate font-medium tabular-nums ${blockedLabel ? 'text-destructive' : 'text-primary'}`}
      >
        {label}
      </p>
      {blockedLabel && (
        <p
          data-testid="planner-drag-blocked"
          role="status"
          className="absolute left-0 top-full z-30 mt-1 w-max max-w-64 rounded-md bg-destructive px-2 py-1 font-semibold text-destructive-foreground shadow-md"
        >
          {blockedLabel}
        </p>
      )}
    </>
  )
}

function PeekTrigger({
  booking,
  timezone,
  enabled,
  children,
}: {
  booking: PlannerBooking
  timezone: string
  enabled: boolean
  children: React.ReactElement
}) {
  if (!enabled) return children
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PlannerBookingPeek booking={booking} timezone={timezone} />
    </Popover>
  )
}

function canDragBooking(
  booking: PlannerBooking,
  flags: { isMoving: boolean; isDragging: boolean; noDrag: boolean },
): boolean {
  return (
    isPlannerDragReschedulable(booking) &&
    booking.occupancyKind === 'BOOKING' &&
    !flags.isMoving &&
    !flags.isDragging &&
    !flags.noDrag
  )
}

function shouldReserveTrigger(
  booking: PlannerBooking,
  flags: { canExtend: boolean; week: boolean; isDragging: boolean },
): boolean {
  return flags.canExtend && !flags.week && !flags.isDragging && hasExtendTrigger(booking)
}

/** Running cards cannot be moved; the card explains why (AUT-2074). */
function isLockedRunning(booking: PlannerBooking, flags: { isDragging: boolean; noDrag: boolean }): boolean {
  return booking.status === 'IN_PROGRESS' && !booking.carWithCustomer && !flags.noDrag && !flags.isDragging
}

/** Locked running cards: hover title plus a toast on press, so touch and keyboard users see the reason too. */
function useLockedRunningReason(booking: PlannerBooking, flags: { isDragging: boolean; noDrag: boolean }) {
  const { t } = useTranslation('workshop')
  const locked = isLockedRunning(booking, flags)
  const reason = t('planner.grid.lockedRunning')
  return {
    title: locked ? reason : undefined,
    onPointerDown: locked ? () => toast.info(reason, { id: `planner-locked-${booking.orderId}` }) : undefined,
  }
}

function draggableId(orderId: string, weekDate: string | undefined, isOverlay: boolean): string {
  if (isOverlay) return `overlay-${orderId}`
  return weekDate ? `${orderId}__${weekDate}` : orderId
}

/** The planned mechanic is away on this very date, not just somewhere within the order (AUT-2411). */
function useIsMechanicAway(orderId: string, week: PlannerBookingBlockProps['week'], date: string | undefined): boolean {
  const awayDays = React.useContext(PlannerAwayOrdersContext)
  const shown = week?.date ?? date
  return !!shown && awayDays.has(awayDayKey(orderId, shown))
}

export function PlannerBookingBlock({
  booking,
  style,
  isDragging = false,
  conflict = null,
  targetLabel,
  timezone,
  blockedLabel,
  week,
  noDrag = false,
  date,
}: PlannerBookingBlockProps) {
  const isHighlighted = React.useContext(PlannerHighlightContext).has(booking.orderId)
  const hasMenu = React.useContext(PlannerMechanicContext) !== null
  const isMoving = React.useContext(PlannerPendingMovesContext).has(booking.orderId)
  const isMechanicAway = useIsMechanicAway(booking.orderId, week, date)
  const focus = useAffectedFocus(booking.orderId, isDragging)
  const canExtend = React.useContext(PlannerExtendContext) !== undefined
  const reserveTrigger = shouldReserveTrigger(booking, { canExtend, week: !!week, isDragging })
  const lockedReason = useLockedRunningReason(booking, { isDragging, noDrag })
  const isDraggable = canDragBooking(booking, { isMoving, isDragging, noDrag })

  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: draggableId(booking.orderId, week?.date, isDragging),
    data: { orderId: booking.orderId },
    disabled: !isDraggable,
  })

  // The original card stays in place while dragging; only the DragOverlay moves.
  const dragStyle = isDragging ? overlayDragStyle(transform) : undefined

  const card = (
    <button
      type="button"
      ref={setNodeRef}
      style={{ ...style, ...dragStyle }}
      data-testid={`planner-booking-${booking.orderId}`}
      data-order-id={booking.orderId}
      data-conflict={conflict ? 'true' : undefined}
      data-affected-focus={focus}
      aria-busy={isMoving || undefined}
      title={lockedReason.title}
      onPointerDown={lockedReason.onPointerDown}
      className={blockClassName({ booking, isDragging, isDraggable, isActive: !!transform, isMechanicAway, conflict, isHighlighted, focus, week })}
      {...(isDraggable ? { ...listeners, ...attributes } : {})}
    >
      <BookingDetails booking={booking} timezone={timezone} isMoving={isMoving} isMechanicAway={isMechanicAway} conflict={conflict} week={week} date={date} reserveTrigger={reserveTrigger} showMenu={hasMenu && !isDragging} />
      <DragTargetLabel isDragging={isDragging} label={targetLabel} blockedLabel={blockedLabel} />
    </button>
  )
  return (
    <PeekTrigger booking={booking} timezone={timezone} enabled={!isDragging}>
      {card}
    </PeekTrigger>
  )
}
