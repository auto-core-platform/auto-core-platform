import type { TFunction } from 'i18next'
import { toast } from 'sonner'

import { formatNumber } from '@/lib/format'
import type { HolidayLeaveRecalc } from '@/api/workshop'

/** Tells the workshop lead how many vacation bookings a holiday change re-charged. */
export function toastLeaveRecalc(t: TFunction<'settings'>, result: HolidayLeaveRecalc | undefined): void {
  // An API that is still on the previous release sends no counts: the save itself succeeded.
  if (!result || !(result.recalculatedLeaves > 0)) return
  const count = result.recalculatedLeaves
  if (result.refundedMinutes <= 0) {
    toast.success(t('workshopHours.toast.leavesRecalculatedCount', { count }))
    return
  }
  const hours = formatNumber(result.refundedMinutes / 60, { maximumFractionDigits: 1 })
  toast.success(t('workshopHours.toast.leavesRecalculated', { count, hours }))
}
