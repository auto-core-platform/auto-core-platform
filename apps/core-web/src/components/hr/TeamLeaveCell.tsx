import { useTranslation } from 'react-i18next'

import type { LeaveRequest } from '@/api/hr'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { statusClassMap } from '@/components/status/status-class-map'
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

export function TeamLeaveCell({
  employeeId,
  employeeName,
  day,
  today,
  booking,
  canBook,
  touch = false,
  bar,
  onEmptyCellClick,
  onBookedCellClick,
}: TeamLeaveCellProps) {
  const { t } = useTranslation('hr')
  const { date, weekday, holidayName, isOff, longDate } = day
  const cellTestId = `leave-cell-${employeeId}-${date}`

  if (booking && bar) {
    return (
      <button
        type='button'
        data-testid={cellTestId}
        data-booking-bar='true'
        className={cn(
          'relative flex min-h-11 cursor-pointer items-center border-b px-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          statusClassMap.BOOKED,
        )}
        aria-label={t('leave.grid.cellAria', {
          name: employeeName,
          date: longDate,
          status: formatStatusLabel('BOOKED'),
        })}
        title={booking.note || holidayName || t('leave.grid.bookedLeave')}
        onClick={() => onBookedCellClick(booking)}
      >
        {bar.span > 0 && (
          <span
            data-testid={`leave-bar-label-${employeeId}-${date}`}
            className='pointer-events-none absolute left-0 top-1/2 z-[1] -translate-y-1/2 truncate px-1 text-xs font-medium'
            style={{ width: `${bar.span * 100}%` }}
          >
            {formatStatusLabel('BOOKED')}
          </span>
        )}
      </button>
    )
  }

  if (booking) {
    return (
      <button
        type='button'
        data-testid={cellTestId}
        className='flex min-h-11 cursor-pointer items-center justify-center border-b border-r px-1 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        aria-label={t('leave.grid.cellAria', {
          name: employeeName,
          date: longDate,
          status: formatStatusLabel('BOOKED'),
        })}
        title={booking.note || holidayName || t('leave.grid.bookedLeave')}
        onClick={() => onBookedCellClick(booking)}
      >
        <StatusBadge status='BOOKED' className='px-1 py-0.5 text-xs' />
      </button>
    )
  }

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
