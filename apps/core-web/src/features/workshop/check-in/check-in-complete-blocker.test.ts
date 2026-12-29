import { describe, expect, it } from 'vitest'
import type { CheckInDraftSnapshot } from './check-in-draft'
import { checkInCompleteBlocker, checkInFooterReason, checkInMissingFields } from './check-in-complete-blocker'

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

describe('without the customer (AUT-3913)', () => {
  const nobody = { ...ready, acknowledged: false, signedByName: '', hasSignature: false }

  it('asks for the reason instead of acknowledgement, name and signature', () => {
    const absence = { absent: true, reason: null }
    expect(checkInCompleteBlocker({ ...nobody, absence })).toEqual({ messageKey: 'checkIn.absent.reasonRequired' })
    expect(checkInMissingFields({ ...nobody, requiredChecksOpen: 0, absence })).toEqual(['absenceReason'])
  })

  it('needs nothing else once a reason is chosen, but keeps the vehicle values', () => {
    const absence = { absent: true, reason: 'KEY_DROP' }
    expect(checkInCompleteBlocker({ ...nobody, absence })).toBeNull()
    expect(checkInMissingFields({ ...nobody, requiredChecksOpen: 1, draft: draft(null, 25), absence })).toEqual([
      'checklist',
      'vehicle',
    ])
  })
})

describe('checkInMissingFields', () => {
  const full = { draft: draft(87000, 25), requiredChecksOpen: 0, acknowledged: true, signedByName: 'Max', hasSignature: true }

  it('is empty when everything required is present', () => {
    expect(checkInMissingFields(full)).toEqual([])
  })

  it('lists every missing field so each can be marked inline', () => {
    expect(
      checkInMissingFields({ draft: draft(null, null), requiredChecksOpen: 2, acknowledged: false, signedByName: ' ', hasSignature: false }),
    ).toEqual(['checklist', 'vehicle', 'acknowledged', 'name', 'signature'])
    expect(checkInMissingFields({ ...full, hasSignature: false })).toEqual(['signature'])
  })
})

describe('checkInFooterReason', () => {
  const base = { nextBlockedByChecklist: false, requiredChecksOpen: 0, reviewing: false, missingFields: [] as never[], online: true }

  it('explains a blocked Weiter first, a blocked completion on the review step, otherwise nothing', () => {
    expect(checkInFooterReason({ ...base, nextBlockedByChecklist: true, requiredChecksOpen: 2 })).toEqual({ kind: 'next', count: 2 })
    expect(checkInFooterReason({ ...base, reviewing: true, missingFields: ['name'] })).toEqual({ kind: 'complete', fields: ['name'] })
    expect(checkInFooterReason({ ...base, reviewing: true })).toBeNull()
    expect(checkInFooterReason({ ...base, missingFields: ['name'] })).toBeNull()
  })

  it('names the missing network first on the review step only', () => {
    expect(checkInFooterReason({ ...base, online: false, reviewing: true, missingFields: ['name'] })).toEqual({ kind: 'offline' })
    expect(checkInFooterReason({ ...base, online: false })).toBeNull()
  })
})

describe('checkInFooterReason with unsaved km (AUT-3903)', () => {
  it('names the km field while its text is not saved', () => {
    expect(
      checkInFooterReason({ nextBlockedByChecklist: false, requiredChecksOpen: 0, reviewing: false, missingFields: [], odometerPending: true, online: false }),
    ).toEqual({ kind: 'odometer' })
  })
})
