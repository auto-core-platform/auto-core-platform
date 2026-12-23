import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/format'
import { formatHoursMinutes, sortDaysForReview, type MonthDay, type MonthEmployeeRow } from '@/pages/hr/month-attendance'

type MonthDayListProps = {
  row: MonthEmployeeRow
  onOpenDay: (employeeId: string, day: string) => void
}

function DayButton({ day, showDoctor, onOpen }: { day: MonthDay; showDoctor: boolean; onOpen: () => void }) {
  const { t } = useTranslation('hr')
  const values = [
    [t('clock.month.csv.in'), day.firstIn ?? '–'],
    [t('clock.month.csv.out'), day.lastOut ?? '–'],
    [t('clock.summary.work'), formatHoursMinutes(day.workMinutes)],
    [t('clock.summary.pause'), formatHoursMinutes(day.pauseMinutes)],
    ...(showDoctor ? [[t('clock.summary.doctor'), formatHoursMinutes(day.doctorMinutes)]] : []),
  ]
  return (
    <Button type='button' variant='ghost' className='h-auto min-h-11 w-full flex-col items-start gap-1 whitespace-normal px-3 py-2 text-left' data-testid='month-day' onClick={onOpen}>
      <span className='flex w-full flex-wrap items-center justify-between gap-2'>
        <span className='font-medium'>{formatDate(day.day)}</span>
        <Badge variant={day.incomplete ? 'destructive' : 'secondary'}>
          {day.incomplete ? t('clock.month.csv.incomplete') : t('clock.month.days.complete')}
        </Badge>
      </span>
      <span className='flex flex-wrap gap-x-3 text-sm font-normal text-muted-foreground'>
        {values.map(([label, value]) => (
          <span key={label}>
            {label} <span className='font-mono tabular-nums text-foreground'>{value}</span>
          </span>
        ))}
      </span>
    </Button>
  )
}

/** All days of one employee in the month, incomplete ones first; a day opens its day view. */
export function MonthDayList({ row, onOpenDay }: MonthDayListProps) {
  const { t } = useTranslation('hr')
  if (row.days.length === 0) {
    return <p className='px-3 py-2 text-sm text-muted-foreground'>{t('clock.month.days.empty')}</p>
  }
  return (
    <ul className='divide-y border-t bg-muted/30' aria-label={t('clock.month.days.label', { name: row.name })}>
      {sortDaysForReview(row.days).map((day) => (
        <li key={day.day}>
          <DayButton day={day} showDoctor={row.doctorMinutes > 0} onOpen={() => onOpenDay(row.employeeId, day.day)} />
        </li>
      ))}
    </ul>
  )
}
