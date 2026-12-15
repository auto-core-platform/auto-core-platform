import { useTranslation } from 'react-i18next'

import { type LeavePreview, useLeavePreview } from '@/api/hr'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { formatNumber } from '@/lib/format/display'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'
import { type LeaveDayPart, dayPartPayload, effectiveDayPart } from './leave-day-part'
import { deductsLeave, type LeaveTypeValue } from './leave-type'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A range the booking API accepts: both dates set and the end not before the start (ranges over New Year are split per year). */
export function isPreviewableRange(startOn: string, endOn: string): boolean {
  return ISO_DATE.test(startOn) && ISO_DATE.test(endOn) && endOn >= startOn
}

function dayLabel(minutes: number, avgMinutesPerWorkday: number): string {
  return formatNumber(approxLeaveDays(minutes, avgMinutesPerWorkday) ?? 0, { maximumFractionDigits: 1 })
}

export type LeaveBookingPreviewState = {
  preview: LeavePreview | undefined
  isError: boolean
  /** True when the server says the range cannot be booked (no workday or not enough leave). */
  blocked: boolean
  /** Half day booked: the preview minutes are half a day, the rest is still counted in whole days. */
  halfDay: boolean
}

export function useLeaveBookingPreview(
  form: { employeeId: string; startOn: string; endOn: string; leaveType?: LeaveTypeValue; dayPart?: LeaveDayPart },
  options: { isManager: boolean; active: boolean },
): LeaveBookingPreviewState {
  const { startOn, endOn } = form
  // Only vacation is charged against the balance, so only it has something to preview.
  const enabled = options.active && deductsLeave(form.leaveType ?? 'VACATION') && isPreviewableRange(startOn, endOn)
  const dayPart = effectiveDayPart(form.dayPart ?? 'FULL', startOn, endOn)
  const query = useLeavePreview({ employeeId: options.isManager ? form.employeeId : undefined, startOn, endOn, ...dayPartPayload(dayPart) }, enabled)
  const preview = enabled ? query.data : undefined
  return { preview, isError: enabled && query.isError, blocked: preview ? !preview.bookable : false, halfDay: dayPart !== 'FULL' }
}

/** Live "workdays and remaining leave before/after" line under the date fields. */
export function LeaveBookingPreview({ state }: { state: LeaveBookingPreviewState }) {
  const { t } = useTranslation('hr')
  if (state.isError) {
    return (
      <p className='text-sm text-muted-foreground' data-testid='leave-preview-error'>
        {t('leave.preview.unavailable')}
      </p>
    )
  }
  return state.preview ? <PreviewSummary preview={state.preview} halfDay={state.halfDay} /> : null
}

function PreviewSummary({ preview, halfDay }: { preview: LeavePreview; halfDay: boolean }) {
  const { t } = useTranslation('hr')
  if (preview.workdays === 0) {
    return (
      <Alert variant='destructive' data-testid='leave-preview'>
        <AlertDescription>{t('leave.preview.noWorkdays')}</AlertDescription>
      </Alert>
    )
  }

  const avg = (preview.minutesCharged / preview.workdays) * (halfDay ? 2 : 1)
  const summary = (
    <>
      <span className='font-medium'>{halfDay ? t('leave.preview.halfDay') : t('leave.preview.days', { count: preview.workdays })}</span>
      {preview.parts.map((part) => (
        <span key={part.year}>
          {' · '}
          {t('leave.preview.rest', {
            year: part.year,
            before: dayLabel(part.remainingBeforeMinutes, avg),
            after: dayLabel(part.remainingAfterMinutes, avg),
          })}
        </span>
      ))}
    </>
  )

  if (!preview.bookable) {
    return (
      <Alert variant='destructive' data-testid='leave-preview'>
        <AlertDescription className='space-y-1'>
          <p>{summary}</p>
          <p className='font-medium'>{t('leave.preview.insufficient')}</p>
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <p className='text-sm' data-testid='leave-preview'>
      {summary}
    </p>
  )
}
