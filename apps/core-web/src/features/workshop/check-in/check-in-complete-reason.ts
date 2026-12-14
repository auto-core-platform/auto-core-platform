import type { TFunction } from 'i18next'
import type { CheckInCompleteBlocker } from './check-in-complete-blocker'

/**
 * The one short line under the disabled "Annahme abschließen" button. The unsaved tyre report has its own visible
 * notice, so it adds no second line.
 */
export function checkInCompleteReasonText(t: TFunction<'workshop'>, blocker: CheckInCompleteBlocker | null): string | null {
  if (!blocker || blocker.messageKey === 'tyreReport.unsavedCheckIn') return null
  return t(
    blocker.messageKey === 'checkIn.errors.CHECK_IN_VEHICLE_VALUES_REQUIRED'
      ? 'checkIn.complete.reason.vehicle'
      : 'checkIn.complete.reason.signature',
  )
}
