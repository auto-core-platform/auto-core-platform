import { describe, expect, it } from 'vitest'
import type { CheckInDraftSnapshot } from './check-in-draft'
import { checkInCompleteBlocker } from './check-in-complete-blocker'

const draft = (odometer: number | null, fuel_level: number | null) =>
  ({ odometer, fuel_level }) as CheckInDraftSnapshot

const ready = { tyreMeasurementPending: false, draft: draft(87000, 25), acknowledged: true, signedByName: 'Max', hasSignature: true }

describe('checkInCompleteBlocker', () => {
  it('lets a complete check-in through', () => {
    expect(checkInCompleteBlocker(ready)).toBeNull()
    expect(checkInCompleteBlocker({ ...ready, draft: draft(0, 0) })).toBeNull()
  })

  it('sends the advisor back to the vehicle step when km or fuel was never captured', () => {
    for (const d of [draft(null, 25), draft(87000, null)]) {
      expect(checkInCompleteBlocker({ ...ready, draft: d })).toEqual({
        messageKey: 'checkIn.errors.CHECK_IN_VEHICLE_VALUES_REQUIRED',
        step: 'vehicle',
      })
    }
  })

  it('keeps the unsaved tyre report and signature checks', () => {
    expect(checkInCompleteBlocker({ ...ready, tyreMeasurementPending: true })).toEqual({ messageKey: 'tyreReport.unsavedCheckIn' })
    for (const patch of [{ acknowledged: false }, { signedByName: '  ' }, { hasSignature: false }]) {
      expect(checkInCompleteBlocker({ ...ready, ...patch })).toEqual({
        messageKey: 'checkIn.errors.CHECK_IN_SIGNATURE_REQUIRED',
      })
    }
  })
})
