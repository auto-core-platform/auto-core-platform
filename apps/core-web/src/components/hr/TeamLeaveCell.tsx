import { useTranslation } from 'react-i18next'

import type { LeaveRequest } from '@/api/hr'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { cn } from '@/lib/utils'

export type TeamLeaveCellProps = {
  employeeId: string
  employeeName: string
  date: string
  booking: LeaveRequest | undefined
  canBook: boolean
  /** Week view: cells keep a 44px touch target, also when empty. */
  touch?: boolean
  onEmptyCellClick: (employeeId: string, date: string) => void
  onBookedCellClick: (booking: LeaveRequest) => void
}

export function TeamLeaveCell({
  employeeId,
  employeeName,
  date,
  booking,
  canBook,
  touch = false,
  onEmptyCellClick,
  onBookedCellClick,
}: TeamLeaveCellProps) {
  const { t } = useTranslation('hr')
  const cellTestId = `leave-cell-${employeeId}-${date}`

  if (booking) {
    return (
      <button
        type='button'
        data-testid={cellTestId}
        className='flex min-h-11 cursor-pointer items-center justify-center border-b border-r bg-success/10 px-1 transition-colors hover:bg-success/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        aria-label={t('leave.grid.cellAria', {
          name: employeeName,
          date,
          status: formatStatusLabel('BOOKED'),
        })}
        title={booking.note || t('leave.grid.bookedLeave')}
        onClick={() => onBookedCellClick(booking)}
      >
        <StatusBadge status='BOOKED' className='px-1 py-0.5 text-xs' />
      </button>
    )
  }

  const cellClassName = cn(
    touch ? 'min-h-11' : 'min-h-10',
    'border-b border-r px-1 transition-colors',
    canBook && 'hover:bg-muted/50',
  )

  if (!canBook) {
    return <div data-testid={cellTestId} className={cellClassName} />
  }

  return (
    <button
      type='button'
      data-testid={cellTestId}
      aria-label={t('leave.grid.bookFor', { name: employeeName, date })}
      className={cn(cellClassName, 'cursor-pointer')}
      onClick={() => onEmptyCellClick(employeeId, date)}
    />
  )
}
