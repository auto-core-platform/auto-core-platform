import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { createCustomerPageActions, createVehiclePageActions } from './customer-vehicle-page-actions'

const CUSTOMER = '11111111-1111-4111-8111-111111111111'
const VEHICLE = '22222222-2222-4222-8222-222222222222'
const t = ((key: string) => key) as unknown as TFunction<'customers'>

function hrefOf(navigate: ReturnType<typeof vi.fn>) {
  return new URL(navigate.mock.calls[0][0] as string, 'http://x')
}

describe('Neuer Kostenvoranschlag from customer and vehicle detail (AUT-1918)', () => {
  it('opens the estimate dialog in place and never navigates (AUT-2697)', () => {
    const navigate = vi.fn()
    const openNewEstimate = vi.fn()
    createCustomerPageActions(t).newEstimate.run({ id: CUSTOMER }, { navigate, openNewEstimate })

    expect(openNewEstimate).toHaveBeenCalledWith(CUSTOMER)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('falls back to the estimate dialog link when the caller cannot open it in place', () => {
    const navigate = vi.fn()
    createCustomerPageActions(t).newEstimate.run({ id: CUSTOMER }, { navigate })

    expect(hrefOf(navigate).searchParams.get('quoteCustomerId')).toBe(CUSTOMER)
  })

  it('hands vehicle and its customer to the estimate dialog', () => {
    const navigate = vi.fn()
    createVehiclePageActions(t as unknown as TFunction<'vehicles'>).newEstimate.run(
      { id: VEHICLE, customer: { id: CUSTOMER } },
      { navigate },
    )

    const url = hrefOf(navigate)
    expect(url.searchParams.get('quoteCustomerId')).toBe(CUSTOMER)
    expect(url.searchParams.get('quoteVehicleId')).toBe(VEHICLE)
  })

  it.each([
    ['SALES', true],
    ['ADMIN', true],
    ['TECH', false],
  ] as const)('is allowed for %s: %s', (role, allowed) => {
    const access = accessForRole(role)
    expect(createCustomerPageActions(t).newEstimate.isAllowed(access)).toBe(allowed)
    expect(createVehiclePageActions(t as unknown as TFunction<'vehicles'>).newEstimate.isAllowed(access)).toBe(allowed)
  })
})
