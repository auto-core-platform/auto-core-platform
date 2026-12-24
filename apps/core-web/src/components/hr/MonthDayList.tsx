import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/format'
import { formatHoursMinutes, sortDaysForReview, type MonthDay, type MonthEmployeeRow } from '@/pages/hr/month-attendance'

type MonthDayListProps = {
  row: MonthEmployeeRow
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

function DayEntry({ day, showDoctor, onOpen }: { day: MonthDay; showDoctor: boolean; onOpen?: () => void }) {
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
      {shifts.map((shift, index) => (
        <ValueLine key={index} values={[[t('clock.month.csv.in'), shift.in ?? '–'], [t('clock.month.csv.out'), shift.out ?? '–']]} />
      ))}
      <ValueLine values={minutes} />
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

/** All days of one employee in the month, incomplete ones first; with `onOpenDay` a day opens its day view. */
export function MonthDayList({ row, onOpenDay }: MonthDayListProps) {
  const { t } = useTranslation('hr')
  if (row.days.length === 0) {
    return <p className='px-3 py-2 text-sm text-muted-foreground'>{t('clock.month.days.empty')}</p>
  }
  return (
    <ul className='divide-y border-t bg-muted/30' aria-label={t('clock.month.days.label', { name: row.name })}>
      {sortDaysForReview(row.days).map((day) => (
        <li key={day.day}>
          <DayEntry day={day} showDoctor={row.doctorMinutes > 0} onOpen={onOpenDay && (() => onOpenDay(row.employeeId, day.day))} />
        </li>
      ))}
    </ul>
  )
}
