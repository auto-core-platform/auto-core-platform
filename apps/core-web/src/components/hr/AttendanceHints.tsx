import { useTranslation } from 'react-i18next'

import { useAttendanceHints, type AttendanceEmployeeHints, type AttendanceHint } from '@/api/hr-attendance-rules'
import { formatIsoDateOnly } from '@/lib/format'
import { formatDayMinutes } from './AttendanceDaySummary'

/** One line per hint with actual and limit, e.g. "Hinweis: Arbeit am Tag 13:00 h, Grenzwert 12:00 h". */
function useHintText() {
  const { t } = useTranslation('hr')
  return (hint: AttendanceHint) =>
    t('clock.hints.line', {
      label: t(`clock.hints.kind.${hint.kind}`, { weeks: hint.weeks }),
      actual: formatDayMinutes(hint.actualMinutes),
      limit: formatDayMinutes(hint.limitMinutes),
    })
}

function HintList({ hints, withDay }: { hints: readonly AttendanceHint[]; withDay: boolean }) {
  const text = useHintText()
  return (
    <ul className='space-y-1'>
      {hints.map((hint) => (
        <li key={`${hint.kind}-${hint.day}-${hint.actualMinutes}`} className='text-sm font-medium text-destructive' data-testid={`attendance-hint-${hint.kind}`}>
          {withDay ? `${formatIsoDateOnly(hint.day)} · ` : ''}
          {text(hint)}
        </li>
      ))}
    </ul>
  )
}

function WeekLines({ row }: { row: AttendanceEmployeeHints }) {
  const { t } = useTranslation('hr')
  return row.weeks.map((week) => (
    <p key={week.weekStart} className='text-sm' data-testid='attendance-week'>
      {t('clock.hints.week', { date: formatIsoDateOnly(week.weekStart), duration: formatDayMinutes(week.workMinutes) })}
      {week.averageMinutes === null
        ? null
        : ` · ${t('clock.hints.average', { weeks: week.averageWeeks, duration: formatDayMinutes(week.averageMinutes) })}`}
    </p>
  ))
}

function Unavailable() {
  const { t } = useTranslation('hr')
  return (
    <p className='text-sm text-muted-foreground' data-testid='attendance-hints-unavailable'>
      {t('clock.hints.unavailable')}
    </p>
  )
}

/** Week total, average and hints of one person and day (`own`: the signed-in employee). */
export function DayHints({ data, error }: Pick<ReturnType<typeof useAttendanceHints>, 'data' | 'error'>) {
  if (error) return <Unavailable />
  return data?.map((row) => (
    <div key={row.employeeId} className='space-y-1' data-testid='attendance-day-hints'>
      <WeekLines row={row} />
      <HintList hints={row.hints} withDay={false} />
    </div>
  ))
}

/** Hints of the whole month, grouped by person. */
export function MonthHints({ from, to, names, include }: { from: string; to: string; names: ReadonlyMap<string, string>; include?: (employeeId: string) => boolean }) {
  const { t } = useTranslation('hr')
  const { data, error } = useAttendanceHints({ from, to })
  if (error) return <Unavailable />
  if (!data) return null
  const rows = data
    .filter((row) => row.hints.length > 0 && (include?.(row.employeeId) ?? true))
    .map((row) => ({ ...row, name: names.get(row.employeeId) ?? t('clock.month.unknownEmployee') }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <section className='space-y-3 rounded-lg border bg-card p-4' aria-labelledby='month-hints-heading' data-testid='month-hints'>
      <h3 id='month-hints-heading' className='text-base font-semibold'>{t('clock.hints.title')}</h3>
      {rows.length === 0 ? <p className='text-sm text-muted-foreground'>{t('clock.hints.none')}</p> : null}
      {rows.map((row) => (
        <div key={row.employeeId} className='space-y-1'>
          <h4 className='text-sm font-semibold'>{row.name}</h4>
          <HintList hints={row.hints} withDay />
        </div>
      ))}
    </section>
  )
}
