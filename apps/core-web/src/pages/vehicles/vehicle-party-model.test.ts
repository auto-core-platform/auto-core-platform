import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Customer } from '@/api/types'
import type { VehiclePartyResponse } from '@/api/vehicles'
import { registerGermanUiForTests } from '@/test/german-ui'
import {
  canManageVehicleParties,
  formatVehiclePartyRole,
  omitOwnerSameAsCustomer,
  splitVehicleParties,
} from './vehicle-party-model'

const owner = { id: 'cust-owner', type: 'PRIVATE', company_name: null, first_name: 'Erika', last_name: 'Muster' }

function party(overrides: Partial<VehiclePartyResponse>): VehiclePartyResponse {
  return {
    id: 'party-1',
    vehicle_id: 'vehicle-1',
    customer_id: owner.id,
    role: 'OWNER',
    valid_from: '2026-01-01',
    valid_to: null,
    source: 'MANUAL',
    notes: null,
    is_active: true,
    customer: owner,
    createdAt: '2026-01-01T08:00:00.000Z',
    updatedAt: '2026-01-01T08:00:00.000Z',
    ...overrides,
  } as VehiclePartyResponse
}

registerGermanUiForTests()

describe('canManageVehicleParties', () => {
  it.each(['OWNER', 'ADMIN', 'SALES'] as const)('allows %s', (role) => {
    expect(canManageVehicleParties(accessForRole(role))).toBe(true)
  })

  it.each(['TECH', 'DEMO'] as const)('denies %s', (role) => {
    expect(canManageVehicleParties(accessForRole(role))).toBe(false)
  })

  it('denies a missing role', () => {
    expect(canManageVehicleParties(accessForRole(null))).toBe(false)
  })
})

describe('splitVehicleParties', () => {
  it('separates active parties from the history', () => {
    const active = party({ id: 'a' })
    const ended = party({ id: 'b', role: 'PREVIOUS_OWNER', is_active: false, valid_to: '2025-12-31' })

    expect(splitVehicleParties([active, ended])).toEqual({ active: [active], history: [ended] })
  })
})

describe('omitOwnerSameAsCustomer', () => {
  const other = { ...owner, id: 'cust-other', first_name: 'Otto', last_name: 'Anders' }

  it('drops the OWNER row of the vehicle customer', () => {
    expect(omitOwnerSameAsCustomer([party({})], owner as unknown as Customer)).toEqual([])
  })

  it('keeps the OWNER row of another person and other roles of the customer', () => {
    const otherOwner = party({ id: 'o', customer: other as VehiclePartyResponse['customer'] })
    const driver = party({ id: 'd', role: 'DRIVER' })
    expect(omitOwnerSameAsCustomer([otherOwner, driver], owner as unknown as Customer)).toEqual([otherOwner, driver])
  })

  it('keeps every party without a vehicle customer', () => {
    expect(omitOwnerSameAsCustomer([party({})], null)).toHaveLength(1)
  })
})

describe('formatVehiclePartyRole', () => {
  it('returns the German role label', () => {
    expect(formatVehiclePartyRole('BILL_TO')).toBe('Rechnungsempfänger')
  })
})
