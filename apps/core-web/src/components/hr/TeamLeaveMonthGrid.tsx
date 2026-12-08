import { useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import type { LeaveRequest } from '@/api/hr'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { TeamLeaveCell } from './TeamLeaveCell'
import { TeamLeaveWeekView } from './TeamLeaveWeekView'

type GridEmployee = Pick<Employee, 'id' | 'name' | 'role'>

export type TeamLeaveMonthGridProps = {
  month: string
  /** ISO date of today in the tenant zone; the week view opens on its week. */
  today: string
  employees: GridEmployee[]
  leaveRequests: LeaveRequest[]
  canBook: boolean
  onEmptyCellClick: (employeeId: string, date: string) => void
  onBookedCellClick: (booking: LeaveRequest) => void
}

function getMonthDays(month: string): string[] {
  const [yearText, monthText] = month.split('-')
  const dayCount = new Date(Date.UTC(Number(yearText), Number(monthText), 0)).getUTCDate()

  return Array.from({ length: dayCount }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`)
}

function getBookingForCell(
  leaveRequests: LeaveRequest[],
  employeeId: string,
  date: string,
): LeaveRequest | undefined {
  return leaveRequests.find(
    (request) =>
      request.employeeId === employeeId &&
      request.status === 'BOOKED' &&
      request.startOn <= date &&
      request.endOn >= date,
  )
}

/** Below lg the 31-day grid would scroll sideways (>= 960px wide): show one week instead. */
const COMPACT_QUERY = '(max-width: 1023px)'

function subscribeCompact(onChange: () => void) {
  const mql = window.matchMedia(COMPACT_QUERY)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

function useIsCompactCalendar(): boolean {
  return useSyncExternalStore(
    subscribeCompact,
    () => window.matchMedia(COMPACT_QUERY).matches,
    () => false,
  )
}

export function TeamLeaveMonthGrid({
  month,
  today,
  employees,
  leaveRequests,
  canBook,
  onEmptyCellClick,
  onBookedCellClick,
}: TeamLeaveMonthGridProps) {
  const { t } = useTranslation('hr')
  useEffect(() => {
    void ensureNamespaceLoaded('hr')
  }, [])

  const days = getMonthDays(month)
  const compact = useIsCompactCalendar()
  const getBooking = (employeeId: string, date: string) => getBookingForCell(leaveRequests, employeeId, date)

  if (compact) {
    return (
      <TeamLeaveWeekView
        key={month}
        month={month}
        today={today}
        employees={employees}
        getBooking={getBooking}
        canBook={canBook}
        onEmptyCellClick={onEmptyCellClick}
        onBookedCellClick={onBookedCellClick}
      />
    )
  }

  return (
    <div className='overflow-x-auto rounded-md border' data-testid='team-leave-month-grid'>
      <div
        className='grid min-w-[960px]'
        style={{ gridTemplateColumns: `minmax(180px, 1.5fr) repeat(${days.length}, minmax(32px, 1fr))` }}
      >
        <div className='sticky left-0 z-10 border-b border-r bg-background px-3 py-2 text-sm font-medium'>
          {t('leave.grid.employee')}
        </div>
        {days.map((date) => (
          <div key={date} className='border-b px-1 py-2 text-center text-xs font-medium text-muted-foreground'>
            {Number(date.slice(-2))}
          </div>
        ))}

        {employees.map((employee) => (
          <div key={employee.id} className='contents'>
            <div className='sticky left-0 z-10 border-b border-r bg-background px-3 py-2 text-sm font-medium'>
              {employee.name}
            </div>
            {days.map((date) => (
              <TeamLeaveCell
                key={date}
                employeeId={employee.id}
                employeeName={employee.name}
                date={date}
                booking={getBooking(employee.id, date)}
                canBook={canBook}
                onEmptyCellClick={onEmptyCellClick}
                onBookedCellClick={onBookedCellClick}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
