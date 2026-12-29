import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VehicleIdentityBanner } from './VehicleIdentityBanner'
import { deWorkshop } from '@/test/de-workshop'

const mocks = vi.hoisted(() => ({ vin: '', resolvedAt: null as string | null, available: true }))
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
    data: { id: 'veh-1', make: 'Porsche', model: '911', year: 1968, vin: mocks.vin, make_brand_id: null, identity_resolved_at: mocks.resolvedAt, identity_keys: { hsn: '0603' } },
    isLoading: false,
  }),
  useResolveVehicleIdentity: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useVehicleIdentityLookup: () => ({ data: { available: mocks.available, suggestion: null } }),
}))

const VIN = 'WVWZZZ1KZ8W123456'

function renderBanner(vin: string, resolvedAt: string | null = null, readOnly = false) {
  mocks.vin = vin
  mocks.resolvedAt = resolvedAt
  return render(<VehicleIdentityBanner vehicleId='veh-1' readOnly={readOnly} />)
}

describe('VehicleIdentityBanner VIN length (AUT-3647)', () => {
  afterEach(() => {
    cleanup()
    mocks.available = true
  })

  it('shows neither the line nor the button without a data provider (AUT-4745)', () => {
    mocks.available = false
    renderBanner(VIN)

    expect(screen.queryByTestId('vehicle-identity-banner')).not.toBeInTheDocument()
    expect(screen.queryByTestId('resolve-vehicle-identity-button')).not.toBeInTheDocument()
  })

  it('shows one neutral line, no stale badge and no resolve button for a short VIN', () => {
    renderBanner('8113456')

    expect(screen.getByText(text.vinNot17)).toBeInTheDocument()
    expect(screen.queryByText(text.staleBadge)).not.toBeInTheDocument()
    expect(screen.queryByText(text.vinRequired)).not.toBeInTheDocument()
    expect(screen.queryByTestId('resolve-vehicle-identity-button')).not.toBeInTheDocument()
  })

  it('offers the first lookup for a 17-character VIN', () => {
    renderBanner(VIN)

    expect(screen.getByText(text.notResolvedYet)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text.reResolve })).toHaveTextContent(text.resolve)
    expect(screen.queryByText(text.vinNot17)).not.toBeInTheDocument()
  })

  it('marks old data as stale and names its keys', () => {
    renderBanner(VIN, '2020-01-01T10:00:00.000Z')

    const row = screen.getByTestId('vehicle-identity-banner')
    expect(row).toHaveTextContent(text.staleBadge)
    expect(row).toHaveTextContent('hsn: 0603')
    expect(screen.getByRole('button', { name: text.reResolve })).toBeEnabled()
  })

  it('offers no lookup on a closed order, and shows no row when nothing is known', () => {
    renderBanner(VIN, '2020-01-01T10:00:00.000Z', true)
    expect(screen.getByTestId('vehicle-identity-banner')).toHaveTextContent('hsn: 0603')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    cleanup()
    expect(renderBanner(VIN, null, true).container).toBeEmptyDOMElement()
  })
})
