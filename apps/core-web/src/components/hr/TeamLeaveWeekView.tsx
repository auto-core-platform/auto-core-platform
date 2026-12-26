import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { formatWeekdayShort } from '@/lib/format'
import { cn } from '@/lib/utils'
import { TeamLeaveRest, type EmployeeRemainingLeave } from './TeamLeaveRest'
import { TeamLeaveCell, getBarForDay, type TeamLeaveCellProps, type TeamLeaveDay } from './TeamLeaveCell'

type WeekViewEmployee = { id: string; name: string; averageWorkdayMinutes?: number; remainingLeave?: EmployeeRemainingLeave }

export type TeamLeaveWeekViewProps = Pick<TeamLeaveCellProps, 'canBook' | 'onEmptyCellClick' | 'onBookedCellClick'> & {
  month: string
  /** ISO date of "today" in the tenant zone; the week containing it opens first. */
  today: string
  /** A date of the shown month whose week opens instead of today's. */
  focusDate?: string
  /** Day facts of the month (holidays, weekend shading, long dates). */
  days: TeamLeaveDay[]
  employees: WeekViewEmployee[]
  getBooking: (employeeId: string, date: string) => TeamLeaveCellProps['booking']
}

/** Weeks of the month as Monday-first rows of 7; days outside the month are null. */
export function getMonthWeeks(month: string): Array<Array<string | null>> {
  const [year, monthNumber] = month.split('-').map(Number)
  const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const leading = (new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay() + 6) % 7
  const cells: Array<string | null> = [
    ...Array<null>(leading).fill(null),
    ...Array.from({ length: dayCount }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`),
  ]
  while (cells.length % 7 !== 0) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7))
}

export function getInitialWeekIndex(weeks: Array<Array<string | null>>, today: string): number {
  const index = weeks.findIndex((week) => week.includes(today))
  return index === -1 ? 0 : index
}

/** The week of the asked-for date while its month is shown, else the week of today. */
function openingWeekIndex(weeks: Array<Array<string | null>>, month: string, today: string, focusDate = ''): number {
  return getInitialWeekIndex(weeks, focusDate.startsWith(month) ? focusDate : today)
}

/** One bar per period; a single-day booking or one with a single day in the shown week keeps the labelled cell. */
function multiDayBar(
  booking: TeamLeaveCellProps['booking'],
  days: string[],
  date: string,
  bookingOn: (day: string) => TeamLeaveCellProps['booking'],
): TeamLeaveCellProps['bar'] {
  if (!booking) return undefined
  const visibleDays = days.filter((day) => day >= booking.startOn && day <= booking.endOn).length
  return visibleDays >= 2 ? getBarForDay(booking, days, date, bookingOn) : undefined
}

export function TeamLeaveWeekView({ month, today, focusDate, days, employees, getBooking, ...cellHandlers }: TeamLeaveWeekViewProps) {
  const { t } = useTranslation('hr')
  const weeks = getMonthWeeks(month)
  const [selected, setSelected] = useState(() => openingWeekIndex(weeks, month, today, focusDate))
  const weekIndex = Math.min(selected, weeks.length - 1)
  const week = weeks[weekIndex]
  const dayByDate = new Map(days.map((day) => [day.date, day]))
  const inMonth = week.filter((day): day is string => day !== null)
  const range = t('leave.grid.weekRange', {
    start: Number(inMonth[0].slice(-2)),
    end: Number(inMonth[inMonth.length - 1].slice(-2)),
  })

  return (
    <div data-testid='team-leave-week-view' className='space-y-2'>
      <div className='flex items-center justify-between gap-2'>
        <Button
          type='button'
          variant='outline'
          size='icon'
          className='size-11'
          disabled={weekIndex === 0}
          aria-label={t('leave.grid.weekPrevious')}
          onClick={() => setSelected(weekIndex - 1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <span className='text-sm font-medium' data-testid='team-leave-week-range'>
          {range}
        </span>
        <Button
          type='button'
          variant='outline'
          size='icon'
          className='size-11'
          disabled={weekIndex === weeks.length - 1}
          aria-label={t('leave.grid.weekNext')}
          onClick={() => setSelected(weekIndex + 1)}
        >
          <ChevronRight aria-hidden />
        </Button>
      </div>

      <div className='overflow-hidden rounded-md border'>
        <div className='grid grid-cols-7'>
          {week.map((date, index) => (
            <div
              key={date ?? `pad-${index}`}
              data-testid={date ? `leave-head-${date}` : undefined}
              data-today={date === today ? 'true' : undefined}
              data-off={date && dayByDate.get(date)?.isOff ? 'true' : undefined}
              aria-current={date === today ? 'date' : undefined}
              title={date ? dayByDate.get(date)?.holidayName : undefined}
              className={cn(
                'border-b border-r px-1 py-2 text-center text-xs font-medium text-muted-foreground',
                date && dayByDate.get(date)?.isOff && 'bg-muted',
                date === today && 'border-b-2 border-b-primary font-semibold text-primary',
              )}
            >
              {date ? (
                <>
                  <div>{formatWeekdayShort(date)}</div>
                  <div>{Number(date.slice(-2))}</div>
                </>
              ) : null}
            </div>
          ))}
          {employees.map((employee) => (
            <div key={employee.id} className='contents'>
              <div className='col-span-7 truncate border-b bg-muted/40 px-3 py-1.5 text-sm font-medium'>
                {employee.name}
                <TeamLeaveRest
                  employeeId={employee.id}
                  remaining={cellHandlers.canBook ? employee.remainingLeave : undefined}
                  averageWorkdayMinutes={employee.averageWorkdayMinutes}
                />
              </div>
              {week.map((date, index) => {
                const day = date ? dayByDate.get(date) : undefined
                const booking = day ? getBooking(employee.id, day.date) : undefined
                return day ? (
                  <TeamLeaveCell
                    key={date}
                    employeeId={employee.id}
                    employeeName={employee.name}
                    day={day}
                    today={today}
                    booking={booking}
                    bar={multiDayBar(booking, inMonth, day.date, (other) => getBooking(employee.id, other))}
                    touch
                    {...cellHandlers}
                  />
                ) : (
                  <div key={`pad-${index}`} aria-hidden className='min-h-11 border-b border-r bg-muted/20' />
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
