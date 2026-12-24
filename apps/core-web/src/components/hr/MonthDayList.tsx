import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useMonthExportLabels } from '@/components/hr/useMonthExportLabels'
import { formatDate } from '@/lib/format'
import { formatHoursMinutes, sortDaysForReview, type MonthDay, type MonthEmployeeRow } from '@/pages/hr/month-attendance'
import { absenceMinutes, absenceTypeText, dayHints, isSunday, type MonthExportLabels } from '@/pages/hr/month-attendance-export'

type MonthDayListProps = {
  row: MonthEmployeeRow
  today: string
  onOpenDay?: (employeeId: string, day: string) => void
}

/** Same precedence as the CSV status column; a day that is fine has no status. */
function DayStatus({ day }: { day: MonthDay }) {
  const { t } = useTranslation('hr')
  if (day.running) return <Badge variant='secondary'>{t('clock.month.csv.running')}</Badge>
  return day.incomplete ? <Badge variant='destructive'>{t('clock.month.csv.incomplete')}</Badge> : null
}

function ValueLine({ values }: { values: string[][] }) {
  return (
    <span className='flex flex-wrap gap-x-3 text-sm font-normal text-muted-foreground'>
      {values.map(([label, value]) => (
        <span key={label}>
          {label} <span className='font-mono tabular-nums text-foreground'>{value}</span>
        </span>
      ))}
    </span>
  )
}

/** Sunday, holiday, absence type and what payroll has to check (AUT-3015); "incomplete" is already the day status. */
function DayMarks({ day, hints, labels }: { day: MonthDay; hints: readonly string[]; labels: MonthExportLabels }) {
  const { t } = useTranslation('hr')
  const shown = hints.filter((hint) => hint !== labels.incomplete)
  if (!isSunday(day.day) && !day.holidayName && day.absences.length === 0 && shown.length === 0) return null
  return (
    <span className='flex flex-wrap gap-2'>
      {isSunday(day.day) ? <Badge variant='secondary'>{t('clock.month.csv.sunday')}</Badge> : null}
      {day.holidayName ? <Badge variant='outline'>{day.holidayName}</Badge> : null}
      {day.absences.length > 0 ? <Badge>{absenceTypeText(day, labels)}</Badge> : null}
      {shown.map((hint) => (
        <Badge key={hint} variant='destructive' className='whitespace-normal'>{hint}</Badge>
      ))}
    </span>
  )
}

/** Night and absence hours of the day, only where there are any. */
function extraValues(day: MonthDay, night: string, absence: string): string[][] {
  const absent = absenceMinutes(day)
  return [
    ...(!day.running && day.nightMinutes > 0 ? [[night, formatHoursMinutes(day.nightMinutes)]] : []),
    ...(absent === null ? [] : [[absence, formatHoursMinutes(absent)]]),
  ]
}

type DayEntryProps = {
  day: MonthDay
  hints: readonly string[]
  labels: MonthExportLabels
  showDoctor: boolean
  onOpen?: () => void
}

function DayEntry({ day, hints, labels, showDoctor, onOpen }: DayEntryProps) {
  const { t } = useTranslation('hr')
  const shifts = day.shifts.length > 0 ? day.shifts : [{ in: null, out: null }]
  // A running day is not part of the month totals, so it shows no minutes either.
  const minutes = day.running
    ? []
    : [
        [t('clock.summary.work'), formatHoursMinutes(day.workMinutes)],
        [t('clock.summary.pause'), formatHoursMinutes(day.pauseMinutes)],
        ...(showDoctor ? [[t('clock.summary.doctor'), formatHoursMinutes(day.doctorMinutes)]] : []),
      ]
  const content = (
    <>
      <span className='flex w-full flex-wrap items-center justify-between gap-2'>
        <span className='font-medium'>{formatDate(day.day)}</span>
        <DayStatus day={day} />
      </span>
      <DayMarks day={day} hints={hints} labels={labels} />
      {shifts.map((shift, index) => (
        <ValueLine key={index} values={[[t('clock.month.days.in'), shift.in ?? '–'], [t('clock.month.days.out'), shift.out ?? '–']]} />
      ))}
      <ValueLine values={[...minutes, ...extraValues(day, t('clock.month.night'), t('clock.month.absences'))]} />
    </>
  )
  const layout = 'flex min-h-11 w-full flex-col items-start gap-1 px-3 py-2 text-left'
  if (!onOpen) return <div className={layout} data-testid='month-day'>{content}</div>
  return (
    <Button type='button' variant='ghost' className={`h-auto whitespace-normal ${layout}`} data-testid='month-day' onClick={onOpen}>
      {content}
    </Button>
  )
}

/** The employee's days with a punch, an absence or a hint, incomplete ones first; with `onOpenDay` a day opens its day view. */
export function MonthDayList({ row, today, onOpenDay }: MonthDayListProps) {
  const { t } = useTranslation('hr')
  const { labels } = useMonthExportLabels()
  const days = sortDaysForReview(row.days)
    .map((day) => ({ day, hints: dayHints(day, today, labels) }))
    .filter(({ day, hints }) => day.booked || day.absences.length > 0 || hints.length > 0)
  if (days.length === 0) {
    return <p className='px-3 py-2 text-sm text-muted-foreground'>{t('clock.month.days.empty')}</p>
  }
  return (
    <ul className='divide-y border-t bg-muted/30' aria-label={t('clock.month.days.label', { name: row.name })}>
      {days.map(({ day, hints }) => (
        <li key={day.day}>
          <DayEntry day={day} hints={hints} labels={labels} showDoctor={row.doctorMinutes > 0} onOpen={onOpenDay && (() => onOpenDay(row.employeeId, day.day))} />
        </li>
      ))}
    </ul>
  )
}
