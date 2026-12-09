import type * as React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { formatNumber } from '@/lib/format'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'
import { ensureNamespaceLoaded } from '@/lib/i18n'

export type LeaveMinutesSummaryProps = {
  minutes: number
  avgMinutesPerWorkday: number
}

/** Leave as working days (one decimal), the exact minutes in the tooltip; minutes only while the workday is unknown. */
export function LeaveMinutesSummary({
  minutes,
  avgMinutesPerWorkday,
}: LeaveMinutesSummaryProps): React.JSX.Element {
  const { t } = useTranslation('hr')
  useEffect(() => {
    void ensureNamespaceLoaded('hr')
  }, [])

  const exact = t('leaveMinutes.min', { count: minutes })
  const days = approxLeaveDays(minutes, avgMinutesPerWorkday)
  if (days === null) return <span>{exact}</span>
  return (
    <span title={exact}>
      {t('leaveMinutes.days', { count: days, days: formatNumber(days, { maximumFractionDigits: 1 }) })}
    </span>
  )
}
