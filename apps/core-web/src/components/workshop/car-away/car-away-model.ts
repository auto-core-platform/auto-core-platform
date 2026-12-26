import type { CarArrivalPayload, TakeCarAwayPayload } from '@/api/workshop'
import { parseIntegerInput } from '@/lib/euro-input'

export type CarAwayReason = TakeCarAwayPayload['reason']
export const CAR_AWAY_REASONS: CarAwayReason[] = ['PART_MISSING', 'CUSTOMER_NEEDS_CAR', 'AWAITING_APPROVAL', 'OTHER']

export type TakeDraft = {
  reason: CarAwayReason | ''
  reasonNote: string
  odometer: string
  takenBy: string
  drivable: 'yes' | 'no' | ''
  safetyNote: string
  managerReason: string
  loanerReturns: 'yes' | 'no' | ''
}

export const emptyTakeDraft = (takenBy: string): TakeDraft => ({
  reason: '',
  reasonNote: '',
  odometer: '',
  takenBy,
  drivable: '',
  safetyNote: '',
  managerReason: '',
  loanerReturns: '',
})

function mileage(text: string): number | null {
  const value = parseIntegerInput(text)
  return value !== null && value >= 0 ? value : null
}

/** i18n key of the first thing still missing, or null when the form can be sent. */
export function takeBlocker(draft: TakeDraft, loanerOut: boolean) {
  if (!draft.reason) return 'carAway.missing.reason'
  if (draft.reason === 'OTHER' && !draft.reasonNote.trim()) return 'carAway.missing.reasonNote'
  if (mileage(draft.odometer) === null) return 'carAway.missing.odometer'
  if (!draft.takenBy.trim()) return 'carAway.missing.takenBy'
  if (!draft.drivable) return 'carAway.missing.drivable'
  if (draft.drivable === 'no' && !draft.managerReason.trim()) return 'carAway.missing.managerReason'
  if (loanerOut && !draft.loanerReturns) return 'carAway.missing.loaner'
  return null
}

export function takePayload(draft: TakeDraft, loanerOut: boolean): TakeCarAwayPayload {
  const drivable = draft.drivable === 'yes'
  return {
    reason: draft.reason as CarAwayReason,
    reasonNote: draft.reasonNote.trim() || undefined,
    odometer: mileage(draft.odometer) ?? 0,
    takenBy: draft.takenBy.trim(),
    drivable,
    safetyNote: draft.safetyNote.trim() || undefined,
    managerReason: drivable ? undefined : draft.managerReason.trim(),
    loanerReturns: loanerOut ? draft.loanerReturns === 'yes' : undefined,
  }
}

export type ArrivalDraft = { odometer: string; lowerReason: string; damage: string }

export const EMPTY_ARRIVAL: ArrivalDraft = { odometer: '', lowerReason: '', damage: '' }

export function isLowerMileage(text: string, previous: number | null): boolean {
  const value = mileage(text)
  return value !== null && previous !== null && value < previous
}

export function arrivalBlocker(draft: ArrivalDraft, previous: number | null) {
  if (mileage(draft.odometer) === null) return 'carAway.missing.odometer'
  if (isLowerMileage(draft.odometer, previous) && !draft.lowerReason.trim()) return 'carAway.missing.lowerReason'
  return null
}

export function arrivalPayload(draft: ArrivalDraft, previous: number | null): CarArrivalPayload {
  return {
    odometer: mileage(draft.odometer) ?? 0,
    odometerLowerReason: isLowerMileage(draft.odometer, previous) ? draft.lowerReason.trim() : undefined,
    newDamageNote: draft.damage.trim() || undefined,
  }
}
