import { renderHook } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useShorteningRule } from './useShorteningRule'
import type { VehicleSaleForm } from './useVehicleSaleForm'

const session = vi.hoisted(() => ({ companyCountryIso: 'AT' }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: session }) }))

beforeAll(async () => {
  await ensureNamespaceLoaded('vehicleStock')
})

const form = { buyerIsConsumer: true, handoverDate: '2026-10-08' } as VehicleSaleForm
const youngCar = { first_registration_date: '2026-06-01', inventory_role: 'USED' } as never

const rule = (country: string, vehicle = youngCar) => {
  session.companyCountryIso = country
  return renderHook(() => useShorteningRule(form, vehicle)).result.current
}

describe('useShorteningRule', () => {
  it('blocks a young car in Austria', () => {
    expect(rule('AT').blockReason).toContain('mehr als ein Jahr')
  })

  it('allows a young used car in Germany and refuses a new one', () => {
    expect(rule('DE')).toEqual({ blockReason: null, registrationMissing: false })
    expect(rule('DE', { inventory_role: 'NEW' } as never).blockReason).toContain('gebrauchten Fahrzeug')
  })
})
