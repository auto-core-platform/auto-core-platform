import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useWorkScheduleLeavePreview } from '@/api/hr'
import { normalizeDaysForSubmit, validateDays, type ScheduleDayFormState } from '@/components/hr/work-schedule-form'
import { InfoHint } from '@/components/ui/info-hint'
import { formatNumber } from '@/lib/format'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'

type WorkScheduleLeavePreviewProps = {
  employeeId: string
  effectiveFrom: string
  siteId: string
  days: ScheduleDayFormState[]
  /** Set while a planned version is edited: saving then patches it instead of creating one. */
  scheduleId?: string | null
}

/** Open leave in days before and after a new version, shown before it is saved. */
export function WorkScheduleLeavePreview({ employeeId, effectiveFrom, siteId, days, scheduleId }: WorkScheduleLeavePreviewProps) {
  const { t } = useTranslation('hr')
  // Incomplete input (no date, no site, invalid week) requests nothing.
  const payload = useMemo(
    () =>
      effectiveFrom && siteId && !validateDays(days)
        ? { effectiveFrom, siteId, days: normalizeDaysForSubmit(days) }
        : null,
    [effectiveFrom, siteId, days],
  )
  const preview = useWorkScheduleLeavePreview(employeeId, payload, scheduleId)

  if (payload === null) return null
  if (preview.isError) {
    return <p role='status' className='text-sm text-muted-foreground'>{t('workSchedule.leavePreview.failed')}</p>
  }
  if (!preview.data) {
    return <p role='status' className='text-sm text-muted-foreground'>{t('workSchedule.leavePreview.loading')}</p>
  }

  const { blocked, neighbourConflict, remainingBeforeMinutes, remainingAfterMinutes, averageBeforeMinutes, averageAfterMinutes } =
    preview.data
  const toDays = (minutes: number, average: number) =>
    t('leaveMinutes.days', {
      count: approxLeaveDays(minutes, average) ?? 0,
      days: formatNumber(approxLeaveDays(minutes, average) ?? 0, { maximumFractionDigits: 1 }),
    })

  if (blocked || neighbourConflict) {
    return (
      <p role='alert' data-testid='schedule-leave-preview' className='text-sm text-destructive'>
        {t(neighbourConflict ? 'workSchedule.leavePreview.neighbourConflict' : 'workSchedule.leavePreview.blocked')}
      </p>
    )
  }

  return (
    <div className='flex items-center gap-1 rounded-md border bg-muted/40 p-3 text-sm' data-testid='schedule-leave-preview'>
      <p role='status' className='font-medium'>
        {t('workSchedule.leavePreview.summary', {
          before: toDays(remainingBeforeMinutes, averageBeforeMinutes),
          after: toDays(remainingAfterMinutes, averageAfterMinutes),
        })}
      </p>
      <InfoHint label={t('workSchedule.leavePreview.ruleLabel')}>{t('workSchedule.leavePreview.rule')}</InfoHint>
    </div>
  )
}
