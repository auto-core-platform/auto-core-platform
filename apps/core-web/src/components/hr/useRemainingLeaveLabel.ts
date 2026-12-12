import { useTranslation } from 'react-i18next'

import { formatNumber } from '@/lib/format'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'

/** "Rest 2026: ≈ 4,5 Tage" (or exact minutes when the workday length is unknown) plus the exact-minutes tooltip text. */
export function useRemainingLeaveLabel(minutes: number, averageWorkdayMinutes: number, year: number) {
  const { t } = useTranslation('hr')
  const days = approxLeaveDays(minutes, averageWorkdayMinutes)
  const exact = t('leave.remainingMinutes', { minutes, year })
  const label =
    days === null ? exact : t('leave.remaining', { count: days, year, days: formatNumber(days, { maximumFractionDigits: 1 }) })
  return { label, exact }
}
