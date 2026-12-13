import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { buildReturnNotice } from './loaner-return-notice'

const t = ((key: string, params?: Record<string, string>) =>
  params ? `${key}|${params.customer}` : key) as unknown as TFunction<'workshop'>
const now = new Date('2026-12-10T10:00:00.000Z')

function booking(overrides: Partial<LoanerBooking>): LoanerBooking {
  return {
    id: 'b1',
    loanerVehicleId: 'v1',
    customerId: 'c1',
    status: 'RESERVED',
    plannedFrom: '2026-12-11T07:00:00.000Z',
    plannedTo: '2026-12-12T07:00:00.000Z',
    customer: { id: 'c1', firstName: 'Max', lastName: 'Mustermann' },
    ...overrides,
  } as LoanerBooking
}

describe('buildReturnNotice', () => {
  it('names the earliest upcoming reservation of the returned car', () => {
    const bookings = [
      booking({ id: 'late', plannedFrom: '2026-12-20T07:00:00.000Z', plannedTo: '2026-12-21T07:00:00.000Z' }),
      booking({ id: 'soon' }),
      booking({ id: 'other', loanerVehicleId: 'v2' }),
    ]
    expect(buildReturnNotice({ loanerVehicleId: 'v1' }, bookings, t, now)).toBe('loaner.returnNotice.next|Max Mustermann')
  })

  it('adds the preparation step when the car goes to preparation', () => {
    expect(buildReturnNotice({ loanerVehicleId: 'v1', vehicleStatus: 'PREPARATION' }, [], t, now)).toBe(
      'loaner.returnNotice.prepare',
    )
  })

  it('stays silent without reservation and preparation', () => {
    expect(buildReturnNotice({ loanerVehicleId: 'v1', vehicleStatus: 'AVAILABLE' }, [], t, now)).toBeUndefined()
  })
})
