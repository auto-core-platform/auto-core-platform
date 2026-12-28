import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VehicleIdentityBanner } from './VehicleIdentityBanner'
import { deWorkshop } from '@/test/de-workshop'

const mocks = vi.hoisted(() => ({ vin: '', available: true }))
const text = deWorkshop.vehicleIdentity

vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/features/actions/action-role-predicates', () => ({
  canReadVehicle: () => true,
  canReadCatalogProviderSettings: () => false,
  canResolveVehicleIdentity: () => true,
}))
vi.mock('@/api/useCatalogProviderSettings', () => ({ useCatalogProviderSettings: () => ({ data: undefined }) }))
vi.mock('@/api/vehicles', () => ({
  useVehicle: () => ({
    data: { id: 'veh-1', make: 'Porsche', model: '911', year: 1968, vin: mocks.vin, make_brand_id: null },
    isLoading: false,
  }),
  useResolveVehicleIdentity: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useVehicleIdentityLookup: () => ({ data: { available: mocks.available, suggestion: null } }),
}))

function renderBanner(vin: string) {
  mocks.vin = vin
  render(<VehicleIdentityBanner vehicleId='veh-1' />)
}

describe('VehicleIdentityBanner VIN length (AUT-3647)', () => {
  afterEach(() => {
    cleanup()
    mocks.available = true
  })

  it('shows neither the line nor the button without a data provider (AUT-4745)', () => {
    mocks.available = false
    renderBanner('WVWZZZ1KZ8W123456')

    expect(screen.queryByTestId('vehicle-identity-banner')).not.toBeInTheDocument()
    expect(screen.queryByText(text.title)).not.toBeInTheDocument()
    expect(screen.queryByTestId('resolve-vehicle-identity-button')).not.toBeInTheDocument()
  })

  it('shows one neutral line, no stale badge and no resolve button for a short VIN', () => {
    renderBanner('8113456')

    expect(screen.getByText(text.vinNot17)).toBeInTheDocument()
    expect(screen.queryByText(text.staleBadge)).not.toBeInTheDocument()
    expect(screen.queryByText(text.vinRequired)).not.toBeInTheDocument()
    expect(screen.queryByTestId('resolve-vehicle-identity-button')).not.toBeInTheDocument()
  })

  it('keeps the stale badge and the resolve button for a 17-character VIN', () => {
    renderBanner('WVWZZZ1KZ8W123456')

    expect(screen.getByText(text.staleBadge)).toBeInTheDocument()
    expect(screen.getByTestId('resolve-vehicle-identity-button')).toHaveTextContent(text.reResolve)
    expect(screen.queryByText(text.vinNot17)).not.toBeInTheDocument()
  })
})
