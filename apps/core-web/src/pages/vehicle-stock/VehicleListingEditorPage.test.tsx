import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import VehicleListingEditorPage from './VehicleListingEditorPage'
import { deVehicleStock } from '@/test/de-vehicleStock'

const mocks = vi.hoisted(() => ({
  enabled: false,
  nova: true,
  patch: vi.fn(),
  listed: [] as { media_id: string }[],
  photos: [] as { id: string; isCover: boolean }[],
  taxScheme: 'MARGIN' as 'MARGIN' | 'STANDARD',
}))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole('ADMIN'),
  useRetryAccess: vi.fn(),
}))
vi.mock('@/api/auth-session', async (original) => ({
  ...await original<typeof import('@/api/auth-session')>(),
  useAuthSession: () => ({ data: { effectiveCapabilities: { nova: mocks.nova, pickerl57a: true, kaufvertragAt: true, willhabenExport: mocks.enabled } } }),
}))
vi.mock('@/api/vehicle-stock', () => ({ useVehicleStockDetail: () => ({ data: { id: 'v1', tax_scheme: mocks.taxScheme, purchases: [{ id: 'p1', status: 'RECEIVED' }] } }) }))
vi.mock('@/api/vehicle-listing', () => ({
  vehicleListingKeys: { detail: () => ['listing'] },
  useVehicleListing: () => ({ isSuccess: true, data: {
    id: 'l1', revision: 1, description_language: 'DE', photos: mocks.listed, price_display: {},
    channels: [
      { platform: 'MOBILE_DE', desired_state: 'INACTIVE' },
      { platform: 'WILLHABEN', desired_state: 'ACTIVE' },
    ],
  } }),
  useVehicleListingValidation: () => ({ data: { channels: [] } }),
  useVehicleListingPriceHistory: () => ({ data: [], isError: false }),
  listingPriceCheckQuery: () => ({ queryKey: ['price-check'], queryFn: async () => [] }),
  useCreateVehicleListing: () => ({ mutateAsync: vi.fn() }),
  usePatchVehicleListing: () => ({ mutateAsync: vi.fn() }),
  usePatchVehicleListingChannel: () => ({ mutateAsync: mocks.patch }),
}))
vi.mock('@/api/vehicle-equipment', () => ({
  useVehicleEquipmentOptions: () => ({ data: [] }),
  useVehicleEquipmentAssignment: () => ({ data: { selections: [], free_text_items: [] } }),
  useReplaceVehicleEquipment: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/api/vehicle-stock-photos', async (original) => ({
  ...await original<typeof import('@/api/vehicle-stock-photos')>(),
  useVehicleStockPhotos: () => ({ data: mocks.photos }),
  useVehiclePhotoThumbnail: (_vehicleId: string, photoId: string) => ({ data: `data:image/jpeg;base64,${photoId}` }),
}))

describe('willhaben capability', () => {
  it.each([false, true])('preserves other channels and only exposes willhaben when enabled is %s', async (enabled) => {
    mocks.enabled = enabled
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/vehicle-stock/v1/listing']}>
          <Routes><Route path="/vehicle-stock/:vehicleId/listing" element={<VehicleListingEditorPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('tab', { name: 'MOBILE.DE' })).toBeInTheDocument()
    const willhaben = screen.queryByRole('tab', { name: 'WILLHABEN' })
    if (enabled) {
      expect(willhaben).toBeInTheDocument()
      fireEvent.mouseDown(willhaben!, { button: 0, ctrlKey: false })
      expect(screen.getByRole('checkbox', { name: /aktiv/i })).toBeChecked()
    } else {
      expect(willhaben).not.toBeInTheDocument()
    }
    expect(mocks.patch).not.toHaveBeenCalled()
  })
})

describe('NoVA capability', () => {
  afterEach(() => {
    mocks.nova = true
  })

  // Positive control: the true case proves the label renders, so the false case cannot pass by accident.
  it.each([true, false])('shows the NoVA confirmation only when NoVA is %s', async (nova) => {
    mocks.nova = nova
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/vehicle-stock/v1/listing']}>
          <Routes><Route path="/vehicle-stock/:vehicleId/listing" element={<VehicleListingEditorPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('tab', { name: 'MOBILE.DE' })).toBeInTheDocument()

    const novaLabel = screen.queryByText('NoVA im Preis enthalten')
    if (nova) {
      expect(novaLabel).toBeInTheDocument()
    } else {
      expect(novaLabel).not.toBeInTheDocument()
    }
  })
})

describe('listing cover', () => {
  afterEach(() => {
    mocks.listed = []
    mocks.photos = []
  })

  it('WHEN another photo moves to first place THEN badge, preview and listing order follow', async () => {
    mocks.listed = [{ media_id: 'first' }, { media_id: 'second' }]
    mocks.photos = [
      { id: 'first', isCover: true },
      { id: 'second', isCover: false },
    ]
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/vehicle-stock/v1/listing']}>
          <Routes><Route path="/vehicle-stock/:vehicleId/listing" element={<VehicleListingEditorPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const badge = await screen.findByText('Titelbild')
    const rows = () => within(badge.ownerDocument.body).getAllByText(/^#\d$/).map((label) => label.closest('li')!)
    const imageOf = (row: HTMLElement) => row.querySelector('img')!.getAttribute('src')
    expect(rows().map(imageOf)).toEqual(['data:image/jpeg;base64,first', 'data:image/jpeg;base64,second'])

    fireEvent.click(screen.getByRole('button', { name: 'Foto 2 nach oben' }))

    expect(rows().map(imageOf)).toEqual(['data:image/jpeg;base64,second', 'data:image/jpeg;base64,first'])
    expect(within(rows()[0]).getByText('Titelbild')).toBeInTheDocument()
    expect(within(rows()[1]).queryByText('Titelbild')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Titelbild des Inserats' })).toHaveAttribute('src', 'data:image/jpeg;base64,second')
  })
})

describe('VAT display of a taxed stock car (AUT-3579)', () => {
  afterEach(() => {
    mocks.taxScheme = 'MARGIN'
  })

  it.each([
    ['STANDARD', 'true'],
    ['MARGIN', null],
  ] as const)('WHEN the car is %s-taxed THEN the margin option has aria-disabled %s', async (scheme, disabled) => {
    mocks.taxScheme = scheme
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/vehicle-stock/v1/listing']}>
          <Routes><Route path="/vehicle-stock/:vehicleId/listing" element={<VehicleListingEditorPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.keyDown(await screen.findByRole('combobox', { name: deVehicleStock.listing.fields.vatDisplay }), { key: 'ArrowDown' })
    const margin = await screen.findByRole('option', { name: deVehicleStock.listing.fields.vatMargin })
    expect(margin.getAttribute('aria-disabled')).toBe(disabled)
  })
})
