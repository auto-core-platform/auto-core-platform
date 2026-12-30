import { describe, expect, it } from 'vitest'
import { pickupUndoPayload, suggestedPickup } from './planner-pickup-offer'

const ZONE = 'Europe/Vienna'

describe('suggestedPickup (AUT-4146)', () => {
  it('offers the new end day at the promised time of day', () => {
    // Promised 26.02. 16:00, the appointment now ends 03.03. 12:00.
    expect(suggestedPickup('2026-02-26T15:00:00.000Z', '2026-03-03T11:00:00.000Z', ZONE)).toBe(
      '2026-03-03T15:00:00.000Z',
    )
  })

  it('keeps the wall-clock time across the change to summer time', () => {
    expect(suggestedPickup('2026-03-27T15:00:00.000Z', '2026-03-31T10:00:00.000Z', ZONE)).toBe(
      '2026-03-31T14:00:00.000Z',
    )
  })

  it('offers the end itself when the promised time of day is before it', () => {
    expect(suggestedPickup('2026-02-26T08:00:00.000Z', '2026-03-03T11:00:00.000Z', ZONE)).toBe(
      '2026-03-03T11:00:00.000Z',
    )
  })

  it('offers nothing while the promise still holds', () => {
    expect(suggestedPickup('2026-03-03T11:00:00.000Z', '2026-03-03T11:00:00.000Z', ZONE)).toBeNull()
    expect(suggestedPickup('2026-03-04T11:00:00.000Z', '2026-03-03T11:00:00.000Z', ZONE)).toBeNull()
  })
})

describe('pickupUndoPayload (AUT-4146)', () => {
  it('restores the old promise and names the adopted one as expected', () => {
    expect(pickupUndoPayload({ previous: 'old', adopted: 'new' })).toEqual({
      pickupPromisedAt: 'old',
      expectedPickupPromisedAt: 'new',
    })
    expect(pickupUndoPayload(undefined)).toEqual({})
  })
})
