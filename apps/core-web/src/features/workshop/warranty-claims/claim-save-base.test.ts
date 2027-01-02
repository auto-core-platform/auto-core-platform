import { describe, expect, it } from 'vitest'
import { claimFixture } from './claim-fixtures.testUtils'
import { baseAfterUnanswered, claimValues, takeOverEditState } from './claim-save-base'
import { draftFromClaim } from './warranty-claim-form'

describe('claim save base (AUT-4236)', () => {
  it('takes over what the server cleared with a save whose answer was lost', () => {
    const base = { ...claimValues(claimFixture()), causingPartLineItemId: 'item-part' }
    const stored = claimFixture({ lines: [], causingPartLineItemId: null })

    const next = baseAfterUnanswered(base, { lineItemIds: [] }, stored)

    expect(next.lineItemIds).toEqual([])
    expect(next.causingPartLineItemId).toBeNull()
  })

  it('leaves the base alone when the unanswered save was not stored', () => {
    const base = claimValues(claimFixture())

    expect(baseAfterUnanswered(base, { complaint: 'Nie angekommen' }, claimFixture())).toEqual(base)
  })

  it('knows a stored brand value as the own one although it was sent with a space', () => {
    const base = claimValues(claimFixture())
    const stored = claimFixture({ data: { faultCode: 'F100' } })

    expect(baseAfterUnanswered(base, { data: { faultCode: 'F100 ' } }, stored).data).toEqual({ faultCode: 'F100' })
  })

  it('keeps what this editor saved when an earlier editor is refused late', () => {
    const mounted = draftFromClaim(claimFixture())
    const savedHere = { ...mounted, causeCorrection: 'Hier gespeichert' }
    const refused = { ...mounted, complaint: 'Von vorher' }

    const next = takeOverEditState(
      { latest: refused, saved: mounted, base: claimValues(claimFixture()) },
      { latest: savedHere, saved: savedHere, base: claimValues(claimFixture({ causeCorrection: 'Hier gespeichert' })) },
      mounted,
    )

    expect(next.latest).toMatchObject({ complaint: 'Von vorher', causeCorrection: 'Hier gespeichert' })
    expect(next.saved.causeCorrection).toBe('Hier gespeichert')
    expect(next.base.causeCorrection).toBe('Hier gespeichert')
  })
})
