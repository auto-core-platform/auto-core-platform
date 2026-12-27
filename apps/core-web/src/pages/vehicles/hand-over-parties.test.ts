import { describe, expect, it } from 'vitest'

import type { VehiclePartyResponse } from '@/api/vehicles'
import { partiesEndingOn } from './hand-over-parties'

const party = (id: string, role: string, valid_from: string | null, is_active = true) =>
  ({ id, role, valid_from, is_active }) as VehiclePartyResponse

describe('partiesEndingOn (AUT-4697)', () => {
  const day = '2020-05-10'

  it('lists payer, leasing and driver that began before the handover', () => {
    const rows = [party('b', 'BILL_TO', null), party('l', 'LEASING', '2020-01-01'), party('d', 'DRIVER', '2020-05-09T00:00:00.000Z')]
    expect(partiesEndingOn(rows, day, '2021-01-01').map((p) => p.id)).toEqual(['b', 'l', 'd'])
  })

  it('leaves warranty provider, ended roles and roles that began later', () => {
    const rows = [party('w', 'WARRANTY_PROVIDER', null), party('x', 'BILL_TO', null, false), party('n', 'BILL_TO', '2020-06-01')]
    expect(partiesEndingOn(rows, day, '2021-01-01')).toEqual([])
    expect(partiesEndingOn(undefined, day, day)).toEqual([])
  })

  it('counts a role of the same day only for a handover of today', () => {
    const rows = [party('s', 'BILL_TO', day)]
    expect(partiesEndingOn(rows, day, day)).toHaveLength(1)
    expect(partiesEndingOn(rows, day, '2021-01-01')).toEqual([])
  })
})
