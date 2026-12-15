import type * as React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { formatNumber } from '@/lib/format'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'
import { ensureNamespaceLoaded } from '@/lib/i18n'

export type LeaveMinutesSummaryProps = {
  minutes: number
  avgMinutesPerWorkday: number
  /** Id of a hidden `data-csv-part` that carries the plain day count (no unit) for the CSV export. */
  csvPart?: string
}

/** Leave as working days (one decimal), the exact minutes in the tooltip; minutes only while the workday is unknown. */
export function LeaveMinutesSummary({
  minutes,
  avgMinutesPerWorkday,
  csvPart,
}: LeaveMinutesSummaryProps): React.JSX.Element {
  const { t } = useTranslation('hr')
  useEffect(() => {
    void ensureNamespaceLoaded('hr')
  }, [])

  const exact = t('leaveMinutes.min', { count: minutes })
  const days = approxLeaveDays(minutes, avgMinutesPerWorkday)
  if (days === null) {
    return (
      <span>
        {exact}
        {csvPart ? <span hidden data-csv-part={csvPart} /> : null}
      </span>
    )
  }
  const daysText = formatNumber(days, { maximumFractionDigits: 1 })
  return (
    <span title={exact}>
      {t('leaveMinutes.days', { count: days, days: daysText })}
      {csvPart ? (
        <span hidden data-csv-part={csvPart}>
          {formatNumber(days, { maximumFractionDigits: 1, useGrouping: false })}
        </span>
      ) : null}
    </span>
  )
}
