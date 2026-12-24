import { useTranslation } from 'react-i18next'

import { useMonthExportLabels } from '@/components/hr/useMonthExportLabels'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatIsoDateOnlyLocalized } from '@/lib/format'
import type { MonthDay, MonthEmployeeRow } from '@/pages/hr/month-attendance'
import { absenceMinutes, absenceTypeText, dayHints, decimalHours, isSunday, weekdayName, type MonthExportLabels } from '@/pages/hr/month-attendance-export'

function DayEntry({ day, today, labels }: { day: MonthDay; today: string; labels: MonthExportLabels }) {
  const { t, i18n } = useTranslation('hr')
  const absence = absenceMinutes(day)
  // A running day has no final minutes yet.
  const finalHours = (minutes: number) => (day.running ? '–' : decimalHours(minutes))
  const figures: Array<[string, string]> = [
    [t('clock.month.csv.in'), day.shifts.map((shift) => shift.in ?? '–').join(', ') || '–'],
    [t('clock.month.csv.out'), day.shifts.map((shift) => shift.out ?? '–').join(', ') || '–'],
    [t('clock.month.csv.pause'), finalHours(day.pauseMinutes)],
    [t('clock.month.csv.work'), finalHours(day.workMinutes)],
    [t('clock.month.csv.absenceHours'), absence === null ? '–' : decimalHours(absence)],
    [t('clock.month.csv.night'), finalHours(day.nightMinutes)],
  ]
  const hints = dayHints(day, today, labels)

  return (
    <li className='space-y-2 rounded-md border p-3' data-testid={`month-day-${day.day}`}>
      <div className='flex flex-wrap items-center gap-2'>
        <span className='text-sm font-medium'>
          {weekdayName(day.day, labels.locale)}, {formatIsoDateOnlyLocalized(day.day, i18n.language)}
        </span>
        {isSunday(day.day) ? <Badge variant='secondary'>{t('clock.month.csv.sunday')}</Badge> : null}
        {day.holidayName ? <Badge variant='outline'>{day.holidayName}</Badge> : null}
        {day.absences.length > 0 ? <Badge>{absenceTypeText(day, labels)}</Badge> : null}
        {day.running ? <Badge variant='secondary'>{labels.running}</Badge> : null}
        {hints.map((hint) => (
          <Badge key={hint} variant='destructive'>{hint}</Badge>
        ))}
      </div>
      <dl className='grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3'>
        {figures.map(([label, value]) => (
          <div key={label} className='flex justify-between gap-2'>
            <dt className='text-muted-foreground'>{label}</dt>
            <dd className='font-mono tabular-nums'>{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  )
}

/** Every calendar day of one employee with the columns of the daily CSV (AUT-3015). */
export function MonthDaysDialog({ row, today, onClose }: { row: MonthEmployeeRow | null; today: string; onClose: () => void }) {
  const { t } = useTranslation('hr')
  const { labels } = useMonthExportLabels()

  return (
    <Dialog open={row !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className='sm:max-w-2xl' aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('clock.month.daysTitle', { name: row?.name ?? '' })}</DialogTitle>
        </DialogHeader>
        {/* Empty until employees have a personnel number (AUT-3065). */}
        <dl className='mb-2 flex gap-2 text-sm'>
          <dt className='text-muted-foreground'>{t('clock.month.csv.personnelNumber')}</dt>
          <dd>–</dd>
        </dl>
        <ul className='space-y-2'>
          {row?.days.map((day) => <DayEntry key={day.day} day={day} today={today} labels={labels} />)}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
