import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import type { LeaveRequest } from '@/api/hr'
import type { LeaveEmployee } from './LeaveBookingSheet'
import { cn } from '@/lib/utils'
import { formatIsoDateLong } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { WorkshopHoliday } from '@/api/workshop'
import { TeamLeaveRest } from './TeamLeaveRest'
import { TeamLeaveCell, getBarForDay, type TeamLeaveDay } from './TeamLeaveCell'
import { TeamLeaveWeekView } from './TeamLeaveWeekView'

type GridEmployee = Pick<Employee, 'id' | 'name' | 'role'> & Pick<LeaveEmployee, 'averageWorkdayMinutes' | 'remainingLeave'>

export type TeamLeaveMonthGridProps = {
  month: string
  employees: GridEmployee[]
  leaveRequests: LeaveRequest[]
  canBook: boolean
  /** Workshop holidays; matched by date or, when repeating annually, by month and day. */
  holidays?: (Pick<WorkshopHoliday, 'name' | 'observedOn' | 'repeatsAnnually'> & { isClosed?: boolean })[]
  /** Tenant-local today (YYYY-MM-DD); the week view opens on its week. */
  today?: string
  /** The week view opens on the week of this date; a new `request` opens it again. */
  focus?: { date: string; request: number }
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

function getBookingForCell(
  leaveRequests: LeaveRequest[],
  employeeId: string,
  date: string,
): LeaveRequest | undefined {
  const onDay = leaveRequests.filter(
    (request) =>
      request.employeeId === employeeId &&
      (request.status === 'BOOKED' || request.status === 'REQUESTED') &&
      request.startOn <= date &&
      request.endOn >= date,
  )
  // Uncredited sick leave lies inside its vacation (AUT-3088): its days read sick.
  return onDay.find((request) => request.leaveType === 'SICK') ?? onDay[0]
}

export function TeamLeaveMonthGrid({
  month,
  employees,
  leaveRequests,
  canBook,
  holidays,
  today,
  focus,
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
        const info: TeamLeaveDay = {
          date,
          weekday,
          holidayName: holiday?.name,
          // Holidays on which the workshop stays open remain working days: named, but not shaded.
          isOff: weekday >= 5 || (holiday !== undefined && holiday.isClosed !== false),
          longDate: formatIsoDateLong(date, i18n.language),
        }
        return info
      }),
    [month, holidays, i18n.language],
  )
  const days = dayInfos.map((info) => info.date)
  const compact = useIsCompactCalendar()
  const getBooking = (employeeId: string, date: string) => getBookingForCell(leaveRequests, employeeId, date)

  if (compact) {
    return (
      <TeamLeaveWeekView
        key={`${month}:${focus?.request ?? 0}`}
        month={month}
        today={today ?? ''}
        focusDate={focus?.date}
        days={dayInfos}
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
            <div className='sticky left-0 z-10 flex flex-col justify-center border-b border-r bg-background px-3 py-1 text-sm font-medium leading-tight'>
              {employee.name}
              <TeamLeaveRest
                employeeId={employee.id}
                remaining={canBook ? employee.remainingLeave : undefined}
                averageWorkdayMinutes={employee.averageWorkdayMinutes}
              />
            </div>
            {dayInfos.map((day) => (
              <TeamLeaveCell
                key={day.date}
                employeeId={employee.id}
                employeeName={employee.name}
                day={day}
                today={today}
                booking={getBooking(employee.id, day.date)}
                bar={getBarForDay(getBooking(employee.id, day.date), days, day.date, (other) => getBooking(employee.id, other))}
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
