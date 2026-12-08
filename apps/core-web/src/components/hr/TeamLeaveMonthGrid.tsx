import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import type { LeaveRequest } from '@/api/hr'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { cn } from '@/lib/utils'
import { formatIsoDateLong } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { WorkshopHoliday } from '@/api/workshop'

type GridEmployee = Pick<Employee, 'id' | 'name' | 'role'>

export type TeamLeaveMonthGridProps = {
  month: string
  employees: GridEmployee[]
  leaveRequests: LeaveRequest[]
  canBook: boolean
  /** Workshop holidays; matched by date or, when repeating annually, by month and day. */
  holidays?: (Pick<WorkshopHoliday, 'name' | 'observedOn' | 'repeatsAnnually'> & { isClosed?: boolean })[]
  /** Tenant-local today (YYYY-MM-DD). */
  today?: string
  onEmptyCellClick: (employeeId: string, date: string) => void
  onBookedCellClick: (booking: LeaveRequest) => void
}

function getMonthDays(month: string): string[] {
  const [yearText, monthText] = month.split('-')
  const dayCount = new Date(Date.UTC(Number(yearText), Number(monthText), 0)).getUTCDate()

  return Array.from({ length: dayCount }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`)
}

const WEEKDAY_KEYS = [
  'leave.grid.weekdays.0',
  'leave.grid.weekdays.1',
  'leave.grid.weekdays.2',
  'leave.grid.weekdays.3',
  'leave.grid.weekdays.4',
  'leave.grid.weekdays.5',
  'leave.grid.weekdays.6',
] as const

function weekdayIndex(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7
}

function findHoliday(holidays: TeamLeaveMonthGridProps['holidays'], date: string) {
  return holidays?.find(
    (holiday) =>
      holiday.observedOn.slice(0, 10) === date ||
      (holiday.repeatsAnnually && holiday.observedOn.slice(5, 10) === date.slice(5)),
  )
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

export function TeamLeaveMonthGrid({
  month,
  employees,
  leaveRequests,
  canBook,
  holidays,
  today,
  onEmptyCellClick,
  onBookedCellClick,
}: TeamLeaveMonthGridProps) {
  const { t, i18n } = useTranslation('hr')
  useEffect(() => {
    void ensureNamespaceLoaded('hr')
  }, [])

  const dayInfos = useMemo(
    () =>
      getMonthDays(month).map((date) => {
        const weekday = weekdayIndex(date)
        const holiday = findHoliday(holidays, date)
        return {
          date,
          weekday,
          holidayName: holiday?.name,
          // Holidays on which the workshop stays open remain working days: named, but not shaded.
          isOff: weekday >= 5 || (holiday !== undefined && holiday.isClosed !== false),
          longDate: formatIsoDateLong(date, i18n.language),
        }
      }),
    [month, holidays, i18n.language],
  )
  const days = dayInfos.map((info) => info.date)
  const bookedLabel = formatStatusLabel('BOOKED')

  return (
    <div className='overflow-x-auto rounded-md border' data-testid='team-leave-month-grid'>
      <div
        className='grid min-w-[960px]'
        style={{ gridTemplateColumns: `minmax(180px, 1.5fr) repeat(${days.length}, minmax(32px, 1fr))` }}
      >
        <div className='sticky left-0 z-10 border-b border-r bg-background px-3 py-2 text-sm font-medium'>
          {t('leave.grid.employee')}
        </div>
        {dayInfos.map(({ date, weekday, holidayName, isOff }) => {
          const isToday = date === today
          return (
            <div
              key={date}
              data-testid={`leave-head-${date}`}
              data-today={isToday ? 'true' : undefined}
              data-off={isOff ? 'true' : undefined}
              title={holidayName}
              aria-current={isToday ? 'date' : undefined}
              className={cn(
                'flex flex-col items-center border-b px-1 py-1 text-center text-xs font-medium text-muted-foreground',
                weekday === 0 && 'border-l-2 border-l-border',
                isOff && 'bg-muted',
                isToday && 'border-b-2 border-b-primary font-semibold text-primary',
              )}
            >
              <span>{t(WEEKDAY_KEYS[weekday])}</span>
              <span>{Number(date.slice(-2))}</span>
            </div>
          )
        })}

        {employees.map((employee) => (
          <div key={employee.id} className='contents'>
            <div className='sticky left-0 z-10 border-b border-r bg-background px-3 py-2 text-sm font-medium'>
              {employee.name}
            </div>
            {dayInfos.map(({ date, weekday, holidayName, isOff, longDate }) => {
              const booking = getBookingForCell(leaveRequests, employee.id, date)
              const cellTestId = `leave-cell-${employee.id}-${date}`

              if (booking) {
                return (
                  <button
                    key={date}
                    type='button'
                    data-testid={cellTestId}
                    className='flex min-h-11 cursor-pointer items-center justify-center border-b border-r bg-success/10 px-1 transition-colors hover:bg-success/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    aria-label={t('leave.grid.cellAria', {
                      name: employee.name,
                      date: longDate,
                      status: bookedLabel,
                    })}
                    title={booking.note || holidayName || t('leave.grid.bookedLeave')}
                    onClick={() => onBookedCellClick(booking)}
                  >
                    <StatusBadge status='BOOKED' className='px-1 py-0.5 text-xs' />
                  </button>
                )
              }

              const cellClassName = cn(
                'min-h-10 border-b border-r px-1 transition-colors',
                weekday === 0 && 'border-l-2 border-l-border',
                isOff && 'bg-muted/60',
                date === today && 'ring-1 ring-inset ring-primary/40',
                canBook && 'hover:bg-muted/50',
              )

              if (!canBook) {
                return <div key={date} data-testid={cellTestId} title={holidayName} className={cellClassName} />
              }

              return (
                <button
                  key={date}
                  type='button'
                  data-testid={cellTestId}
                  aria-label={t('leave.grid.bookFor', { name: employee.name, date: longDate })}
                  title={holidayName}
                  className={cn(cellClassName, 'cursor-pointer')}
                  onClick={() => onEmptyCellClick(employee.id, date)}
                />
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
