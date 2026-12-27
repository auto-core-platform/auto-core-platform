import { useTranslation } from 'react-i18next'

import type { LeaveRequest } from '@/api/hr'
import { dayPartLabelKey } from '@/components/hr/leave-day-part'
import { leaveTypeClass, leaveTypeLabelKey, leaveTypeShortKey } from '@/components/hr/leave-type'
import { cn } from '@/lib/utils'

/** Per-day facts shared by the month grid and the week view. */
export type TeamLeaveDay = {
  date: string
  /** 0 = Monday. */
  weekday: number
  holidayName?: string
  /** Weekend or closed holiday: shaded. */
  isOff: boolean
  /** Long localized date for accessible names. */
  longDate: string
}

export type TeamLeaveCellProps = {
  employeeId: string
  employeeName: string
  day: TeamLeaveDay
  today?: string
  booking: LeaveRequest | undefined
  canBook: boolean
  /** Week view: cells keep a 44px touch target, also when empty. */
  touch?: boolean
  /**
   * Month grid: the booking renders as a continuous bar (colour only per day). `span` > 0 marks the
   * first day of the bar, which carries the single label across `span` columns.
   */
  bar?: { span: number }
  onEmptyCellClick: (employeeId: string, date: string) => void
  onBookedCellClick: (booking: LeaveRequest) => void
}

/**
 * Bar geometry of a day (month grid and week view): `span` > 0 on the first visible day of a booking, with its visible length (>= 2).
 * `bookingOn` ends the bar where another booking covers a day, e.g. sick leave inside vacation (AUT-3088).
 */
export function getBarForDay(
  booking: LeaveRequest | undefined,
  days: string[],
  date: string,
  bookingOn: (day: string) => LeaveRequest | undefined = () => booking,
): { span: number } | undefined {
  if (!booking) return undefined
  const shows = (day: string | undefined) =>
    day !== undefined && day >= booking.startOn && day <= booking.endOn && bookingOn(day) === booking
  const start = days.indexOf(date)
  if (shows(days[start - 1])) return { span: 0 }
  let end = start
  while (shows(days[end + 1])) end += 1
  const length = end - start + 1
  // A single short cell shows colour only; details come from the tooltip and the accessible name.
  return { span: length >= 2 ? length : 0 }
}

/** Open requests are hatched, confirmed bookings solid. */
const REQUESTED_HATCH =
  'bg-[repeating-linear-gradient(135deg,transparent_0_4px,hsl(var(--info)/0.25)_4px_8px)]'

/** Open requests read "Beantragt"; decided bookings show the short leave-type label. */
function useBookingShortLabel(booking: LeaveRequest): string {
  const { t } = useTranslation('hr')
  return booking.status === 'REQUESTED' ? t('leave.status.REQUESTED') : t(leaveTypeShortKey(booking.leaveType))
}

function useBookingStatusLabel(booking: LeaveRequest): string {
  const { t } = useTranslation('hr')
  const typeLabel = t(leaveTypeLabelKey(booking.leaveType))
  const label = booking.dayPart === 'FULL' ? typeLabel : `${typeLabel}, ${t(dayPartLabelKey(booking.dayPart))}`
  return booking.status === 'REQUESTED' ? `${label}, ${t('leave.status.REQUESTED')}` : label
}

/** Half day: an inner fill covers only the left (morning) or right (afternoon) half; the cell stays whole and clickable. */
const HALF_FILL = {
  MORNING: 'left-0',
  AFTERNOON: 'right-0',
} as const

type TeamLeaveBookingBarProps = Pick<TeamLeaveCellProps, 'employeeId' | 'employeeName' | 'day' | 'onBookedCellClick'> & {
  booking: LeaveRequest
  bar: { span: number }
}

function TeamLeaveBookingBar({ employeeId, employeeName, day, booking, bar, onBookedCellClick }: TeamLeaveBookingBarProps) {
  const { t } = useTranslation('hr')
  const { date, holidayName, longDate } = day
  const statusLabel = useBookingStatusLabel(booking)
  const shortLabel = useBookingShortLabel(booking)
  return (
    <button
      type='button'
      data-testid={`leave-cell-${employeeId}-${date}`}
      data-booking-bar='true'
      data-status={booking.status}
      className={cn(
        'relative flex min-h-11 cursor-pointer items-center border-b px-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        booking.dayPart === 'FULL' && leaveTypeClass(booking.leaveType),
        booking.status === 'REQUESTED' && REQUESTED_HATCH,
      )}
      data-day-part={booking.dayPart}
      aria-label={t('leave.grid.cellAria', {
        name: employeeName,
        date: longDate,
        status: statusLabel,
      })}
      title={booking.note || holidayName || t(leaveTypeLabelKey(booking.leaveType))}
      onClick={() => onBookedCellClick(booking)}
    >
      {booking.dayPart === 'FULL' ? null : (
        <span
          aria-hidden='true'
          data-testid={`leave-half-fill-${employeeId}-${date}`}
          className={cn('pointer-events-none absolute inset-y-0 w-1/2 border-y', leaveTypeClass(booking.leaveType), HALF_FILL[booking.dayPart])}
        />
      )}
      {bar.span > 0 && (
        <span
          data-testid={`leave-bar-label-${employeeId}-${date}`}
          className='pointer-events-none absolute left-0 top-1/2 z-[1] -translate-y-1/2 truncate px-1 text-xs font-medium'
          style={{ width: `${bar.span * 100}%` }}
        >
          {shortLabel}
        </span>
      )}
    </button>
  )
}

type TeamLeaveBadgeCellProps = Pick<TeamLeaveCellProps, 'employeeId' | 'employeeName' | 'day' | 'onBookedCellClick'> & {
  booking: LeaveRequest
}

function TeamLeaveBadgeCell({ employeeId, employeeName, day, booking, onBookedCellClick }: TeamLeaveBadgeCellProps) {
  const { t } = useTranslation('hr')
  const { date, holidayName, longDate } = day
  const statusLabel = useBookingStatusLabel(booking)
  const shortLabel = useBookingShortLabel(booking)
  return (
    <button
      type='button'
      data-testid={`leave-cell-${employeeId}-${date}`}
      data-status={booking.status}
      data-day-part={booking.dayPart}
      className='flex min-h-11 cursor-pointer items-center justify-center border-b border-r px-0.5 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      aria-label={t('leave.grid.cellAria', {
        name: employeeName,
        date: longDate,
        status: statusLabel,
      })}
      title={booking.note || holidayName || t(leaveTypeLabelKey(booking.leaveType))}
      onClick={() => onBookedCellClick(booking)}
    >
      <span
        className={cn(
          'inline-flex max-w-full items-center truncate rounded-full border px-0.5 py-0.5 text-xs font-medium',
          leaveTypeClass(booking.leaveType),
          booking.status === 'REQUESTED' && REQUESTED_HATCH,
        )}
      >
        {booking.dayPart === 'FULL' ? (
          shortLabel
        ) : (
          <span className='flex min-w-0 flex-col items-center leading-tight'>
            <span className='max-w-full truncate'>{shortLabel}</span>
            <span className='max-w-full truncate'>{t(`leave.dayPart.short.${booking.dayPart}`)}</span>
          </span>
        )}
      </span>
    </button>
  )
}

type TeamLeaveEmptyCellProps = Pick<
  TeamLeaveCellProps,
  'employeeId' | 'employeeName' | 'day' | 'today' | 'canBook' | 'touch' | 'onEmptyCellClick'
>

function TeamLeaveEmptyCell({
  employeeId,
  employeeName,
  day,
  today,
  canBook,
  touch = false,
  onEmptyCellClick,
}: TeamLeaveEmptyCellProps) {
  const { t } = useTranslation('hr')
  const { date, weekday, holidayName, isOff, longDate } = day
  const cellTestId = `leave-cell-${employeeId}-${date}`

  const cellClassName = cn(
    touch ? 'min-h-11' : 'min-h-10',
    'border-b border-r px-1 transition-colors',
    !touch && weekday === 0 && 'border-l-2 border-l-border',
    isOff && 'bg-muted/60',
    date === today && 'ring-1 ring-inset ring-primary/40',
    canBook && 'hover:bg-muted/50',
  )

  if (!canBook) {
    return <div data-testid={cellTestId} title={holidayName} className={cellClassName} />
  }

  return (
    <button
      type='button'
      data-testid={cellTestId}
      aria-label={t('leave.grid.bookFor', { name: employeeName, date: longDate })}
      title={holidayName}
      className={cn(cellClassName, 'cursor-pointer')}
      onClick={() => onEmptyCellClick(employeeId, date)}
    />
  )
}

export function TeamLeaveCell(props: TeamLeaveCellProps) {
  const { booking, bar, employeeId, employeeName, day, onBookedCellClick } = props
  if (!booking) return <TeamLeaveEmptyCell {...props} />
  if (bar) return <TeamLeaveBookingBar {...{ employeeId, employeeName, day, booking, bar, onBookedCellClick }} />
  return <TeamLeaveBadgeCell {...{ employeeId, employeeName, day, booking, onBookedCellClick }} />
}
