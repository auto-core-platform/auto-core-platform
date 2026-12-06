import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { type AttendanceEvent, useHrAttendance } from '@/api/hr'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { addLocalDays, formatLocalDateInZone, formatTimeInZone } from '@/lib/format'

const LOOKBACK_DAYS = 30

type ReviewItem = { event: AttendanceEvent; day: string }

type AutoClosedReviewPanelProps = {
  today: string
  timezone: string
  employeeNames: ReadonlyMap<string, string>
  onReview: (employeeId: string, day: string) => void
}

/** Open task for the manager: shifts the 23:59 job closed that nobody has checked or corrected yet. */
export function AutoClosedReviewPanel({ today, timezone, employeeNames, onReview }: AutoClosedReviewPanelProps) {
  const { t } = useTranslation('hr')
  const { data: events = [] } = useHrAttendance(addLocalDays(today, -LOOKBACK_DAYS), today)

  const items = useMemo<ReviewItem[]>(
    () => events
      .filter((event) => event.needsReview && !event.voided)
      .map((event) => ({ event, day: formatLocalDateInZone(new Date(event.occurredAt), timezone) }))
      .sort((left, right) => right.event.occurredAt.localeCompare(left.event.occurredAt)),
    [events, timezone],
  )

  if (items.length === 0) return null

  return (
    <Alert data-testid='auto-closed-review'>
      <AlertTitle>{t('clock.review.title')}</AlertTitle>
      <AlertDescription className='space-y-2'>
        <p>{t('clock.review.description', { count: items.length })}</p>
        <ul className='space-y-2'>
          {items.map(({ event, day }) => (
            <li key={event.id} className='flex flex-wrap items-center justify-between gap-2'>
              <span>
                {employeeNames.get(event.employeeId) ?? event.employeeId} · {day} · {formatTimeInZone(event.occurredAt, timezone) ?? '—'}
              </span>
              <Button type='button' variant='outline' size='sm' className='min-h-11' onClick={() => onReview(event.employeeId, day)}>
                {t('clock.review.open')}
              </Button>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
