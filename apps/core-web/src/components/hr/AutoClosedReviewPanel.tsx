import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { type AttendanceEvent, useConfirmAttendanceReview, useHrAttendance } from '@/api/hr'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  attendanceReviewActionId,
  createAttendanceConfirmReviewAction,
  type AttendanceReviewContext,
  type AttendanceReviewRecord,
} from '@/features/actions/hr-attendance-review-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { addLocalDays, formatLocalDateInZone, formatTimeInZone } from '@/lib/format'

import { findShiftReviews, shiftReviewLabel } from './shift-review'

const LOOKBACK_DAYS = 30

type ReviewItem = { event: AttendanceEvent; day: string; summary: string }

type AutoClosedReviewPanelProps = {
  today: string
  timezone: string
  employeeNames: ReadonlyMap<string, string>
  onReview: (employeeId: string, day: string, eventId: string) => void
}

/** "Stimmt so" on the page and in Cmd+K run the same registry action. */
function useConfirmReviewAction(items: readonly ReviewItem[]) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const { mutate, isPending } = useConfirmAttendanceReview()
  const onConfirm = useCallback((eventId: string) => {
    mutate({ eventId, payload: {} }, {
      onSuccess: () => toast.success(t('clock.review.confirmed')),
      onError: (error) => toast.error(getErrorMessage(error, t('clock.review.confirmFailed'))),
    })
  }, [mutate, t])
  const definitions = useMemo(() => [createAttendanceConfirmReviewAction(t)], [t])
  const record = useMemo<AttendanceReviewRecord>(
    () => ({ items: items.map(({ event, summary }) => ({ eventId: event.id, summary })) }),
    [items],
  )
  const runContext = useMemo<AttendanceReviewContext>(() => ({ onConfirm }), [onConfirm])
  usePublishPageActions(definitions, record, runContext, access)
  return { definitions, record, runContext, access, isPending }
}

/** Open task for the manager: shifts closed by the auto-close job or longer than the review threshold, one line per shift. */
export function AutoClosedReviewPanel({ today, timezone, employeeNames, onReview }: AutoClosedReviewPanelProps) {
  const { t } = useTranslation('hr')
  const { data: events = [] } = useHrAttendance(addLocalDays(today, -LOOKBACK_DAYS), today)

  const items = useMemo<ReviewItem[]>(
    () => findShiftReviews(events).map((review) => {
      const { employeeId, occurredAt } = review.anchor
      const day = formatLocalDateInZone(new Date(occurredAt), timezone)
      const name = employeeNames.get(employeeId) ?? employeeId
      const time = formatTimeInZone(occurredAt, timezone) ?? '—'
      return { event: review.anchor, day, summary: `${name} · ${day} · ${time} · ${shiftReviewLabel(t, review)}` }
    }),
    [events, timezone, employeeNames, t],
  )
  const { isPending, ...confirm } = useConfirmReviewAction(items)

  if (items.length === 0) return null

  return (
    <Alert data-testid='auto-closed-review'>
      <AlertTitle>{t('clock.review.title', { count: items.length })}</AlertTitle>
      <AlertDescription className='space-y-2'>
        <ul className='space-y-2'>
          {items.map(({ event, day, summary }) => (
            <li key={event.id} className='flex flex-wrap items-center justify-between gap-2'>
              <span>{summary}</span>
              <span className='flex gap-2'>
                <Button type='button' variant='outline' size='sm' className='min-h-11' onClick={() => onReview(event.employeeId, day, event.id)}>
                  {t('clock.review.open')}
                </Button>
                <RegistryActionByIdButton
                  {...confirm}
                  actionId={attendanceReviewActionId(event.id)}
                  label={t('clock.review.confirm')}
                  size='sm'
                  className='min-h-11'
                  disabled={isPending}
                  showIcon={false}
                />
              </span>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
