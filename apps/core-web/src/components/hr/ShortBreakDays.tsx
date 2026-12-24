import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { Badge } from '@/components/ui/badge'
import { formatIsoDateOnlyLocalized } from '@/lib/format'
import { employeeDaySearch } from '@/pages/hr/clock-url-state'

type ShortBreakDaysProps = {
  employeeId: string
  name: string
  days: readonly string[]
  /** False for readers without the team day view: the days are then plain text. */
  linked: boolean
}

/** Count of days with a too short break in the month table, each day linked to that employee's day view. */
export function ShortBreakDays({ employeeId, name, days, linked }: ShortBreakDaysProps) {
  const { i18n } = useTranslation()
  const [searchParams] = useSearchParams()
  if (days.length === 0) return <span className='text-muted-foreground'>0</span>
  return (
    <div className='flex flex-wrap items-center gap-x-2' data-testid='month-short-break'>
      <Badge variant='destructive'>{days.length}</Badge>
      {days.map((day) => {
        const date = formatIsoDateOnlyLocalized(day, i18n.language)
        if (!linked) return <span key={day} className='text-sm'>{date}</span>
        return (
          <Link
            key={day}
            to={{ search: employeeDaySearch(searchParams, employeeId, day) }}
            aria-label={`${name} ${date}`}
            className='inline-flex min-h-11 min-w-11 items-center justify-center text-sm text-primary underline underline-offset-4'
          >
            {date}
          </Link>
        )
      })}
    </div>
  )
}
