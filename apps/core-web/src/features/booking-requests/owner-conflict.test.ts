import { describe, expect, it } from 'vitest'

import { parseOwnerConflict } from './owner-conflict'

const body = (data: unknown) => ({ response: { status: 409, data } })

describe('parseOwnerConflict', () => {
  it('reads the vehicle and owner of the owner-mismatch conflict', () => {
    expect(
      parseOwnerConflict(
        body({
          code: 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH',
          vehicle: { id: 'v-1', plate: 'W 123 AB', label: 'VW Golf', ownerName: 'Max Mustermann' },
        }),
      ),
    ).toEqual({ id: 'v-1', plate: 'W 123 AB', label: 'VW Golf', ownerName: 'Max Mustermann' })
  })

  it('returns null for other codes and for a conflict without a vehicle', () => {
    expect(parseOwnerConflict(body({ code: 'ONLINE_BOOKING_SLOT_TAKEN', vehicle: { id: 'v-1' } }))).toBeNull()
    expect(parseOwnerConflict(body({ code: 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH' }))).toBeNull()
    expect(parseOwnerConflict(new Error('boom'))).toBeNull()
  })
})
