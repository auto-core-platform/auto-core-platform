import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useHrAttendance } from '@/api/hr'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { addLocalDays, formatLocalDateInZone, formatTimeInZone } from '@/lib/format'

import { findShiftReviews, shiftReviewLabel } from './shift-review'

const LOOKBACK_DAYS = 30

type AutoClosedReviewPanelProps = {
  today: string
  timezone: string
  employeeNames: ReadonlyMap<string, string>
  onReview: (employeeId: string, day: string) => void
}

/** Open task for the manager: shifts closed by the auto-close job or longer than the review threshold, one line per shift. */
export function AutoClosedReviewPanel({ today, timezone, employeeNames, onReview }: AutoClosedReviewPanelProps) {
  const { t } = useTranslation('hr')
  const { data: events = [] } = useHrAttendance(addLocalDays(today, -LOOKBACK_DAYS), today)

  const items = useMemo(() => findShiftReviews(events), [events])

  if (items.length === 0) return null

  return (
    <Alert data-testid='auto-closed-review'>
      <AlertTitle>{t('clock.review.title', { count: items.length })}</AlertTitle>
      <AlertDescription className='space-y-2'>
        <ul className='space-y-2'>
          {items.map((item) => {
            const { anchor } = item
            const day = formatLocalDateInZone(new Date(anchor.occurredAt), timezone)
            return (
              <li key={anchor.id} className='flex flex-wrap items-center justify-between gap-2'>
                <span>
                  {employeeNames.get(anchor.employeeId) ?? anchor.employeeId} · {day} · {formatTimeInZone(anchor.occurredAt, timezone) ?? '—'} · {shiftReviewLabel(t, item)}
                </span>
                <Button type='button' variant='outline' size='sm' className='min-h-11' onClick={() => onReview(anchor.employeeId, day)}>
                  {t('clock.review.open')}
                </Button>
              </li>
            )
          })}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
