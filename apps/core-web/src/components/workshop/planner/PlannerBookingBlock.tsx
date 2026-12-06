import * as React from 'react'
import { useDraggable } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { useNavigate } from 'react-router-dom'
import type { PlannerBooking } from '@/api/workshop'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Spinner } from '@/components/ui/spinner'
import { formatTimeInZone } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PlannerBookingMenu } from './PlannerBookingMenu'
import { PlannerMechanicContext } from './planner-mechanic-context'
import { PlannerPendingMovesContext } from './planner-pending-moves'
import { PlannerTyreChip } from './PlannerTyreChip'

interface PlannerBookingBlockProps {
  booking: PlannerBooking
  style?: React.CSSProperties
  isDragging?: boolean
  week?: { date: string; timezone: string }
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
  return (
    <div className="flex items-center justify-between gap-1">
      <StatusBadge status={booking.status} compact={compact} className={compact ? undefined : 'px-1.5'} />
      {showMenu && <PlannerBookingMenu booking={booking} />}
    </div>
  )
}

function BookingDetails({
  booking,
  isMoving,
  week,
  showMenu,
}: {
  booking: PlannerBooking
  isMoving: boolean
  showMenu: boolean
  week: PlannerBookingBlockProps['week']
}) {
  const plate = booking.vehicle.plate ?? `${booking.vehicle.make} ${booking.vehicle.model}`
  const chip = booking.tyreSets?.length ? <PlannerTyreChip booking={booking} /> : null
  const status = <BookingStatus booking={booking} compact={!!week} showMenu={showMenu} />

  return (
    <>
      <div className="flex max-w-full items-center gap-1">
        {isMoving && <Spinner className="size-2.5 shrink-0" />}
        <span className="block truncate font-medium">{booking.orderNumber}</span>
      </div>
      <p className="max-w-full truncate text-muted-foreground">{plate}</p>
      {week ? (
        <div className="flex w-full items-center justify-between gap-1 whitespace-nowrap tabular-nums text-muted-foreground">
          <span>{formatTimeInZone(booking.scheduledStartAt, week.timezone)}–{formatTimeInZone(booking.scheduledEndAt, week.timezone)}</span>
          {status}
        </div>
      ) : (
        <>
          {status}
          {chip}
          {!chip && booking.mechanicName && (
            <p className="max-w-full truncate text-muted-foreground">{booking.mechanicName}</p>
          )}
        </>
      )}
      {week && chip}
    </>
  )
}

export function PlannerBookingBlock({
  booking,
  style,
  isDragging = false,
  week,
}: PlannerBookingBlockProps) {
  const navigate = useNavigate()
  const hasMenu = React.useContext(PlannerMechanicContext) !== null
  const isMoving = React.useContext(PlannerPendingMovesContext).has(booking.orderId)
  const isDraggable =
    booking.status === 'SCHEDULED' && booking.occupancyKind === 'BOOKING' && !isMoving && !isDragging
  const bookingDragId = week ? `${booking.orderId}__${week.date}` : booking.orderId

  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: isDragging ? `overlay-${booking.orderId}` : bookingDragId,
    data: { orderId: booking.orderId },
    disabled: !isDraggable,
  })

  const dragStyle = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined

  const gridPosition = week ? 'relative min-h-11 w-full' : 'absolute h-22'
  const openOrder = () => navigate(`/workshop/orders/${booking.orderId}`)

  return (
    <button
      type="button"
      ref={setNodeRef}
      style={{ ...style, ...dragStyle }}
      data-testid={`planner-booking-${booking.orderId}`}
      aria-busy={isMoving || undefined}
      className={cn(
        'pointer-events-auto flex flex-col justify-center rounded-md border px-2 py-1 text-left text-xs shadow-sm',
        isDragging ? 'absolute inset-0 z-20 touch-none opacity-60' : gridPosition,
        !isDragging && 'z-10',
        transform && 'touch-none',
        booking.occupancyKind === 'UNSCHEDULED_ON_FLOOR'
          ? 'border-warning/40 bg-warning/10 text-warning'
          : 'border-border bg-card text-foreground',
        isDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
      )}
      onClick={openOrder}
      {...(isDraggable ? { ...listeners, ...attributes } : {})}
    >
      <BookingDetails booking={booking} isMoving={isMoving} week={week} showMenu={hasMenu && !isDragging} />
    </button>
  )
}
