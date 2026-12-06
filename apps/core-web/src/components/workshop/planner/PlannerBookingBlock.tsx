import * as React from 'react'
import { useDraggable } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import type { PlannerBooking } from '@/api/workshop'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Spinner } from '@/components/ui/spinner'
import { formatTimeInZone } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PlannerPendingMovesContext } from './planner-pending-moves'
import { PlannerTyreChip } from './PlannerTyreChip'

interface PlannerBookingBlockProps {
  booking: PlannerBooking
  style?: React.CSSProperties
  isDragging?: boolean
  week?: { date: string; timezone: string }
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

function WeekTimeRow({
  booking,
  timezone,
  status,
}: {
  booking: PlannerBooking
  timezone: string
  status: React.ReactNode
}) {
  return (
    <div className="flex w-full items-center justify-between gap-1 whitespace-nowrap tabular-nums text-muted-foreground">
      <span>{formatTimeInZone(booking.scheduledStartAt, timezone)}–{formatTimeInZone(booking.scheduledEndAt, timezone)}</span>
      {status}
    </div>
  )
}

function DayDetails({
  booking,
  status,
  chip,
}: {
  booking: PlannerBooking
  status: React.ReactNode
  chip: React.ReactNode
}) {
  return (
    <>
      {status}
      {chip}
      {!chip && booking.mechanicName && (
        <p className="max-w-full truncate text-muted-foreground">{booking.mechanicName}</p>
      )}
    </>
  )
}

function bookingToneClass(booking: PlannerBooking) {
  if (booking.occupancyKind === 'UNSCHEDULED_ON_FLOOR') return 'border-warning/40 bg-warning/10 text-warning'
  if (booking.warnings?.length) return 'border-warning/60 bg-card text-foreground'
  return 'border-border bg-card text-foreground'
}

function BookingDetails({
  booking,
  isMoving,
  week,
}: {
  booking: PlannerBooking
  isMoving: boolean
  week: PlannerBookingBlockProps['week']
}) {
  const plate = booking.vehicle.plate ?? `${booking.vehicle.make} ${booking.vehicle.model}`
  const chip = booking.tyreSets?.length ? <PlannerTyreChip booking={booking} /> : null
  const status = <StatusBadge status={booking.status} compact={!!week} className={week ? undefined : 'px-1.5'} />

  return (
    <>
      <div className="flex max-w-full items-center gap-1">
        {isMoving && <Spinner className="size-2.5 shrink-0" />}
        <span className="block truncate font-medium">{booking.orderNumber}</span>
        <OverlapMarker booking={booking} />
      </div>
      <p className="max-w-full truncate text-muted-foreground">{plate}</p>
      {week ? (
        <WeekTimeRow booking={booking} timezone={week.timezone} status={status} />
      ) : (
        <DayDetails booking={booking} status={status} chip={chip} />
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
        bookingToneClass(booking),
        isDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
      )}
      onClick={openOrder}
      {...(isDraggable ? { ...listeners, ...attributes } : {})}
    >
      <BookingDetails booking={booking} isMoving={isMoving} week={week} />
    </button>
  )
}
