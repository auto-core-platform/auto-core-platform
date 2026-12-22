import { hasVehicleValues, type CheckInDraftSnapshot } from './check-in-draft'
import type { CheckInPhotoBlock } from './check-in-review-photos'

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

export type CheckInMissingField =
  | 'checklist'
  | 'vehicle'
  | 'acknowledged'
  | 'name'
  | 'signature'

/** Every required entry still missing, so each field can show its own reason inline. */
export function checkInMissingFields(input: {
  draft: CheckInDraftSnapshot
  requiredChecksOpen: number
  acknowledged: boolean
  signedByName: string
  hasSignature: boolean
}): CheckInMissingField[] {
  const missing: CheckInMissingField[] = []
  if (input.requiredChecksOpen > 0) missing.push('checklist')
  if (!hasVehicleValues(input.draft)) missing.push('vehicle')
  if (!input.acknowledged) missing.push('acknowledged')
  if (!input.signedByName.trim()) missing.push('name')
  if (!input.hasSignature) missing.push('signature')
  return missing
}

export type CheckInFooterReason =
  | { kind: 'next'; count: number }
  | { kind: 'complete'; fields: CheckInMissingField[] }
  | CheckInPhotoBlock

/** Why "Weiter" or "Annahme abschließen" is disabled; shown as one visible line under the buttons. */
export function checkInFooterReason(input: {
  nextBlockedByChecklist: boolean
  requiredChecksOpen: number
  reviewing: boolean
  missingFields: CheckInMissingField[]
  photoBlock?: CheckInPhotoBlock | null
}): CheckInFooterReason | null {
  if (input.nextBlockedByChecklist) return { kind: 'next', count: input.requiredChecksOpen }
  if (!input.reviewing) return null
  if (input.missingFields.length > 0) return { kind: 'complete', fields: input.missingFields }
  return input.photoBlock ?? null
}
