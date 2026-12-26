import { useTranslation } from 'react-i18next'

import { type LeavePreview, useLeavePreview } from '@/api/hr'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { InfoHint } from '@/components/ui/info-hint'
import { formatNumber } from '@/lib/format/display'
import { FALLBACK_AVG_WORKDAY_MINUTES, approxLeaveDays } from '@/lib/hr-leave-minutes'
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
  /** Half day booked: only the workday label changes, days are always minutes / the employee's model average. */
  halfDay: boolean
  /** Average workday of the employee's work schedule: the one divisor shared with toast, list and detail. */
  averageWorkdayMinutes: number
}

function hoursMinutes(minutes: number): { hours: number; minutes: string } {
  return { hours: Math.floor(minutes / 60), minutes: String(minutes % 60).padStart(2, '0') }
}

export function useLeaveBookingPreview(
  form: { employeeId: string; startOn: string; endOn: string; leaveType?: LeaveTypeValue; dayPart?: LeaveDayPart },
  /** `excludeLeaveId`: the booking being edited does not count against itself. */
  options: { isManager: boolean; active: boolean; averageWorkdayMinutes?: number; excludeLeaveId?: string },
): LeaveBookingPreviewState {
  const { startOn, endOn } = form
  // Only vacation is charged against the balance, so only it has something to preview.
  const enabled = options.active && deductsLeave(form.leaveType ?? 'VACATION') && isPreviewableRange(startOn, endOn)
  const dayPart = effectiveDayPart(form.dayPart ?? 'FULL', startOn, endOn)
  const query = useLeavePreview({ employeeId: options.isManager ? form.employeeId : undefined, startOn, endOn, ...dayPartPayload(dayPart), excludeLeaveId: options.excludeLeaveId }, enabled)
  const preview = enabled ? query.data : undefined
  return { preview, isError: enabled && query.isError, blocked: preview ? !preview.bookable : false,
    halfDay: dayPart !== 'FULL',
    averageWorkdayMinutes: options.averageWorkdayMinutes && options.averageWorkdayMinutes > 0 ? options.averageWorkdayMinutes : FALLBACK_AVG_WORKDAY_MINUTES,
  }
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
  return state.preview ? <PreviewSummary preview={state.preview} halfDay={state.halfDay} avg={state.averageWorkdayMinutes} /> : null
}

/** First six months: booking beyond the leave earned so far is allowed, only said (AUT-4241). */
function AccruedHint({ parts, avg }: { parts: LeavePreview['parts']; avg: number }) {
  const { t } = useTranslation('hr')
  const accrued = parts.find((part) => part.accruedMinutes != null)?.accruedMinutes
  if (accrued == null) return null
  return (
    <div className='flex items-center gap-2 text-sm font-medium' data-testid='leave-preview-accrued'>
      <span>{t('leave.preview.accrued', { days: dayLabel(accrued, avg) })}</span>
      <InfoHint label={t('leave.preview.accruedHintLabel')}>{t('leave.preview.accruedHint')}</InfoHint>
    </div>
  )
}

function PreviewSummary({ preview, halfDay, avg }: { preview: LeavePreview; halfDay: boolean; avg: number }) {
  const { t } = useTranslation('hr')
  if (preview.workdays === 0) {
    return (
      <Alert variant='destructive' data-testid='leave-preview'>
        <AlertDescription>{t('leave.preview.noWorkdays')}</AlertDescription>
      </Alert>
    )
  }

  const summary = (
    <>
      <span className='font-medium'>{halfDay ? t('leave.preview.halfDay') : t('leave.preview.days', { count: preview.workdays })}</span>
      <span>
        {' · '}
        {t('leave.preview.hoursMinutes', hoursMinutes(preview.minutesCharged))}
      </span>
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
    <div className='space-y-1'>
      <p className='text-sm' data-testid='leave-preview'>
        {summary}
      </p>
      <AccruedHint parts={preview.parts} avg={avg} />
    </div>
  )
}
