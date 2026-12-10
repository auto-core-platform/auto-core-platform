import { hasVehicleValues, type CheckInDraftSnapshot } from './check-in-draft'

export type CheckInCompleteBlocker =
  | { messageKey: 'tyreReport.unsavedCheckIn' }
  | { messageKey: 'checkIn.errors.CHECK_IN_VEHICLE_VALUES_REQUIRED'; step: 'vehicle' }
  | { messageKey: 'checkIn.errors.CHECK_IN_SIGNATURE_REQUIRED' }

/** What stops "complete" before anything is sent, in the order the advisor should fix it. */
export function checkInCompleteBlocker(input: {
  tyreMeasurementPending: boolean
  draft: CheckInDraftSnapshot
  acknowledged: boolean
  signedByName: string
  hasSignature: boolean
}): CheckInCompleteBlocker | null {
  if (input.tyreMeasurementPending) return { messageKey: 'tyreReport.unsavedCheckIn' }
  if (!hasVehicleValues(input.draft)) {
    return { messageKey: 'checkIn.errors.CHECK_IN_VEHICLE_VALUES_REQUIRED', step: 'vehicle' }
  }
  if (!input.acknowledged || !input.signedByName.trim() || !input.hasSignature) {
    return { messageKey: 'checkIn.errors.CHECK_IN_SIGNATURE_REQUIRED' }
  }
  return null
}
