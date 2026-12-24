import { useTranslation } from 'react-i18next'

import { useHrMyAttendance, useHrMyAttendanceDayTotals } from '@/api/hr'
import { formatDayMinutes, SummaryTile } from '@/components/hr/AttendanceDaySummary'
import { MonthSwitcher } from '@/components/hr/MonthSwitcher'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnlyLocalized, formatIsoDatePartsLocalized } from '@/lib/format'
import { useSearchParamValue } from '@/pages/hr/clock-url-state'
import { parseMonthParam } from '@/pages/hr/leave-month-url-state'
import { buildMonthRows, monthRange, type MonthDay, type MonthEmployeeRow } from '@/pages/hr/month-attendance'

type MyAttendanceSectionProps = {
  /** Tenant-local today (`YYYY-MM-DD`). */
  today: string
  timezone: string
}

/** Own events and server day totals of one month, turned into the same day rows as the team month view. */
function useMyMonth(month: string, currentMonth: string, timezone: string) {
  const { from, to } = monthRange(month)
  const events = useHrMyAttendance(from, to)
  const totals = useHrMyAttendanceDayTotals(from, to, { live: month === currentMonth })
  const [row] = buildMonthRows(events.data ?? [], new Map(), timezone, totals.data ?? [])
  return {
    row: row as MonthEmployeeRow | undefined,
    isLoading: events.isLoading || totals.isLoading,
    error: events.error ?? totals.error,
  }
}

function shiftTimes(day: MonthDay): string {
  return day.shifts.map((shift) => `${shift.in ?? '—'} – ${shift.out ?? '—'}`).join(', ') || '—'
}

function DayRow({ day }: { day: MonthDay }) {
  const { t, i18n } = useTranslation('hr')
  const weekday = formatIsoDatePartsLocalized(day.day, i18n.language, { weekday: 'short' })
  return (
    <li className='flex items-start justify-between gap-3 rounded-md border bg-card px-3 py-2' data-testid={`my-day-${day.day}`}>
      <div className='min-w-0'>
        <p className='text-sm font-medium'>{`${weekday} ${formatIsoDateOnlyLocalized(day.day, i18n.language)}`}</p>
        <p className='font-mono text-sm text-muted-foreground'>{shiftTimes(day)}</p>
        {day.running ? <Badge variant='secondary'>{t('clock.month.csv.running')}</Badge> : null}
        {day.incomplete ? <Badge variant='destructive'>{t('clock.month.csv.incomplete')}</Badge> : null}
      </div>
      <div className='shrink-0 text-right'>
        <p className='font-mono text-base font-semibold tabular-nums'>{formatDayMinutes(day.workMinutes)}</p>
        {day.pauseMinutes > 0 ? (
          <p className='text-xs text-muted-foreground'>{`${t('clock.summary.pause')} ${formatDayMinutes(day.pauseMinutes)}`}</p>
        ) : null}
        {day.doctorMinutes > 0 ? (
          <p className='text-xs text-muted-foreground'>{`${t('clock.summary.doctor')} ${formatDayMinutes(day.doctorMinutes)}`}</p>
        ) : null}
      </div>
    </li>
  )
}

function MonthContent({ row }: { row: MonthEmployeeRow | undefined }) {
  const { t } = useTranslation('hr')
  return (
    <>
      <div role='group' aria-label={t('clock.myTimes.total')}>
        <dl className='grid grid-cols-3 gap-2'>
          <SummaryTile label={t('clock.summary.work')} minutes={row?.workMinutes ?? 0} testId='my-month-work' />
          <SummaryTile label={t('clock.summary.pause')} minutes={row?.pauseMinutes ?? 0} testId='my-month-pause' />
          <SummaryTile label={t('clock.summary.doctor')} minutes={row?.doctorMinutes ?? 0} testId='my-month-doctor' />
        </dl>
      </div>
      {row ? (
        <ul className='space-y-2'>
          {[...row.days].reverse().map((day) => <DayRow key={day.day} day={day} />)}
        </ul>
      ) : (
        <Empty className='p-4 md:p-4'>
          <EmptyDescription>{t('clock.myTimes.empty')}</EmptyDescription>
        </Empty>
      )}
    </>
  )
}

/** AUT-3021: the signed-in person's past days and month totals, read only. */
export function MyAttendanceSection({ today, timezone }: MyAttendanceSectionProps) {
  const { t } = useTranslation('hr')
  const currentMonth = today.slice(0, 7)
  const [monthParam, setMonth] = useSearchParamValue('month')
  const month = parseMonthParam(monthParam) ?? currentMonth
  const { row, isLoading, error } = useMyMonth(month, currentMonth, timezone)

  return (
    <section className='space-y-3' aria-labelledby='my-attendance-heading'>
      <div className='flex items-center gap-2'>
        <h2 id='my-attendance-heading' className='text-lg font-semibold'>{t('clock.myTimes.days')}</h2>
        <InfoHint label={t('clock.myTimes.hintLabel')}>{t('clock.myTimes.info')}</InfoHint>
      </div>
      <MonthSwitcher month={month} currentMonth={currentMonth} onChange={setMonth} />
      {error ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('clock.attendanceUnavailable')}</AlertTitle>
          <AlertDescription>{getErrorMessage(error, t('clock.toast.loadAttendanceFailed'))}</AlertDescription>
        </Alert>
      ) : isLoading ? (
        <Skeleton className='h-48 w-full' />
      ) : (
        <MonthContent row={row} />
      )}
    </section>
  )
}
