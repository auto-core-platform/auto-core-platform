import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import VehicleListingEditorPage from '@/pages/vehicle-stock/VehicleListingEditorPage'
import { EntityActionConfirmHost } from './action-confirm-host'
import baseline from './registry-parity.baseline.json'
import {
  createVehicleListingActions,
  listVehicleListingActions,
  type VehicleListingActionContext,
  type VehicleListingActionRecord,
} from './vehicle-listing-actions'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  role: 'ADMIN' as FixtureRole,
  patch: vi.fn(),
  patchChannel: vi.fn(),
  replaceEquipment: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mocks.role),
  useRetryAccess: vi.fn(),
}))
vi.mock('@/api/auth-session', async (original) => ({
  ...(await original<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({
    data: { activeRole: mocks.role, effectiveCapabilities: { nova: true, willhabenExport: false } },
  }),
}))
vi.mock('@/api/vehicle-stock', () => ({
  useVehicleStockDetail: () => ({
    data: { id: 'v1', year: 2021, make: 'Audi', model: 'A4', purchases: [{ id: 'p1', status: 'RECEIVED' }] },
  }),
}))
vi.mock('@/api/vehicle-listing', () => ({
  vehicleListingKeys: { detail: () => ['listing'] },
  useVehicleListingPriceHistory: () => ({ data: [], isError: false }),
  listingPriceCheckQuery: () => ({ queryKey: ['price-check'], queryFn: async () => [] }),
  useVehicleListing: () => ({
    isSuccess: true,
    refetch: vi.fn(),
    data: {
      id: 'l1',
      revision: 1,
      listing_ref: 'L1',
      description: '',
      description_language: 'DE',
      price_display: {},
      photo_ids: ['ph1', 'ph2'],
      photos: [{ media_id: 'ph1' }, { media_id: 'ph2' }],
      channels: [{ platform: 'MOBILE_DE', desired_state: 'ACTIVE' }],
    },
  }),
  useVehicleListingValidation: () => ({ data: { channels: [] }, isError: false, refetch: vi.fn() }),
  useCreateVehicleListing: () => ({ mutateAsync: vi.fn() }),
  usePatchVehicleListing: () => ({ mutateAsync: mocks.patch }),
  usePatchVehicleListingChannel: () => ({ mutateAsync: mocks.patchChannel }),
}))
vi.mock('@/api/vehicle-equipment', () => ({
  useVehicleEquipmentOptions: () => ({
    data: [{ id: 'eq-1', label_de: 'Klima', label_en: 'AC' }],
  }),
  useVehicleEquipmentAssignment: () => ({ data: { selections: [], free_text_items: [] } }),
  useReplaceVehicleEquipment: () => ({ mutateAsync: mocks.replaceEquipment }),
}))
vi.mock('@/api/vehicle-stock-photos', async (original) => ({
  ...await original<typeof import('@/api/vehicle-stock-photos')>(),
  useVehiclePhotoThumbnail: () => ({ data: undefined, isError: false }),
  useVehicleStockPhotos: () => ({
    data: [
      { id: 'ph1', width: 800, height: 600 },
      { id: 'ph2', width: 800, height: 600 },
      { id: 'ph3', width: 640, height: 480 },
    ],
  }),
}))

const t = ((key: string, options?: { position?: number }) =>
  options?.position ? `${key}:${options.position}` : key) as unknown as TFunction<'vehicleStock'>

const record: VehicleListingActionRecord = {
  id: 'v1',
  revisionConflict: false,
  loadFailed: false,
  createFailed: false,
  validationFailed: false,
  listedPhotoIds: ['ph1', 'ph2'],
  excludedPhotos: [{ id: 'ph3', width: 640, height: 480 }],
  equipment: [{ id: 'eq-1', label: 'AC', assertion: null }],
  channels: [{ platform: 'MOBILE_DE', active: true }],
  assertions: {
    damageFree: true,
    metallic: null,
    guarantee: null,
    jahreswagen: null,
    recommendation: null,
    demoVehicle: null,
  },
}

function context(): VehicleListingActionContext {
  return {
    navigate: vi.fn(),
    refresh: vi.fn(),
    retryLoad: vi.fn(),
    retryCreate: vi.fn(),
    retryValidation: vi.fn(),
    movePhoto: vi.fn(),
    togglePhoto: vi.fn(),
    setEquipment: vi.fn(),
    setAssertion: vi.fn(),
    setChannelActive: vi.fn(),
  }
}

function renderEditor() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/vehicle-stock/v1/listing']}>
        <Routes>
          <Route path="/vehicle-stock/:vehicleId/listing" element={<VehicleListingEditorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function palette(role: FixtureRole | null, rec: VehicleListingActionRecord, ctx = context()) {
  return mapRegistryActionsToPalette(listVehicleListingActions(t), accessForRole(role), rec, ctx, () => '')
}

describe('Vehicle listing editor registry actions (AUT-1166)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    mocks.role = 'ADMIN'
  })

  it('has no grandfathered buttons left on the listing editor page', () => {
    expect((baseline as string[]).filter((entry) => entry.startsWith('pages/vehicle-stock/VehicleListingEditorPage.tsx'))).toEqual([])
  })

  it('offers the editor actions in Cmd+K with the same enabled state as the page', () => {
    const items = palette('ADMIN', record)
    expect(items.map((item) => item.id)).toEqual([
      'vehicleListing.back',
      'vehicleListing.movePhotoUp',
      'vehicleListing.movePhotoDown',
      'vehicleListing.excludePhoto',
      'vehicleListing.includePhoto',
      'vehicleListing.equipment',
      'vehicleListing.exportAssertion',
      'vehicleListing.channelActive',
    ])
    const up = items.find((item) => item.id === 'vehicleListing.movePhotoUp')
    // The page keeps the unavailable move buttons disabled; Cmd+K lists only the moves that can run.
    expect(up?.children?.map((child) => child.id)).toEqual(['vehicleListing.movePhotoUp.ph2'])
    const down = items.find((item) => item.id === 'vehicleListing.movePhotoDown')
    expect(down?.children?.map((child) => child.id)).toEqual(['vehicleListing.movePhotoDown.ph1'])
  })

  it('shows the recovery actions only while their state applies', () => {
    const failed = palette('ADMIN', {
      ...record,
      revisionConflict: true,
      loadFailed: true,
      createFailed: true,
      validationFailed: true,
    })
    expect(failed.map((item) => item.id)).toEqual(
      expect.arrayContaining([
        'vehicleListing.refresh',
        'vehicleListing.retryLoad',
        'vehicleListing.retryCreate',
        'vehicleListing.retryValidation',
      ]),
    )
    const healthy = palette('ADMIN', record).map((item) => item.id)
    expect(healthy).not.toContain('vehicleListing.refresh')
    expect(healthy).not.toContain('vehicleListing.retryLoad')
  })

  it('hides every action from Cmd+K for a role without access', () => {
    expect(palette('TECH', record)).toEqual([])
    const actions = createVehicleListingActions(t)
    for (const action of Object.values(actions)) {
      expect(action.isAllowed(accessForRole('TECH'))).toBe(false)
      expect(action.isAllowed(accessForRole('ADMIN'))).toBe(true)
    }
  })

  it('runs move, include, equipment and assertion handlers from the palette without a confirm', () => {
    const ctx = context()
    const items = palette('ADMIN', record, ctx)
    items.find((item) => item.id === 'vehicleListing.includePhoto')?.children?.[0]?.onSelect()
    expect(ctx.togglePhoto).toHaveBeenCalledWith('ph3')
    items.find((item) => item.id === 'vehicleListing.movePhotoDown')?.children?.[0]?.onSelect()
    expect(ctx.movePhoto).toHaveBeenCalledWith('ph1', 1)
    const equipment = items.find((item) => item.id === 'vehicleListing.equipment')
    equipment?.children?.[0]?.children?.[0]?.onSelect()
    expect(ctx.setEquipment).toHaveBeenCalledWith('eq-1', 'PRESENT')
    const assertion = items.find((item) => item.id === 'vehicleListing.exportAssertion')
    assertion?.children?.[1]?.children?.[1]?.onSelect()
    expect(ctx.setAssertion).toHaveBeenCalledWith('metallic', false)
  })

  it('asks the same registry confirm before removing a photo from Cmd+K', async () => {
    const ctx = context()
    render(<EntityActionConfirmHost />)
    palette('ADMIN', record, ctx)
      .find((item) => item.id === 'vehicleListing.excludePhoto')
      ?.children?.[0]?.onSelect()
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('listing.confirm.excludePhoto.title')
    expect(ctx.togglePhoto).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'listing.confirm.excludePhoto.confirmLabel' }))
    expect(ctx.togglePhoto).toHaveBeenCalledWith('ph1')
  })

  it('asks the same registry confirm before unpublishing a portal from Cmd+K and from the page', async () => {
    const ctx = context()
    render(<EntityActionConfirmHost />)
    const mobile = palette('ADMIN', record, ctx).find((item) => item.id === 'vehicleListing.channelActive')?.children?.[0]
    // Only the available state is offered: the portal is active, so only "off" runs.
    expect(mobile?.children?.map((child) => child.id)).toEqual([
      'vehicleListing.channelActive.MOBILEDE.deactivate',
    ])
    mobile?.children?.[0]?.onSelect()
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('listing.confirm.unpublish.title')
    expect(ctx.setChannelActive).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'listing.confirm.unpublish.confirmLabel' }))
    expect(ctx.setChannelActive).toHaveBeenCalledWith('MOBILE_DE', false)

    mocks.patchChannel.mockResolvedValue({ id: 'l1', revision: 2, listing_ref: 'L1', description: '', description_language: 'DE', price_display: {}, photos: [], channels: [] })
    renderEditor()
    fireEvent.click(await screen.findByRole('checkbox', { name: /aktiv/i }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Portal deaktivieren?')
    expect(mocks.patchChannel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Deaktivieren' }))
    await waitFor(() =>
      expect(mocks.patchChannel).toHaveBeenCalledWith({
        platform: 'MOBILE_DE',
        payload: { expected_revision: 1, desired_state: 'INACTIVE' },
      }),
    )
  })

  it('navigates back to the vehicle only (no editing rebuilt in the palette)', () => {
    const ctx = context()
    palette('ADMIN', record, ctx)[0]?.onSelect()
    expect(ctx.navigate).toHaveBeenCalledWith('/vehicle-stock/v1')
    expect(ctx.movePhoto).not.toHaveBeenCalled()
  })

  it('renders the editor buttons from the registry (data-action-id)', async () => {
    const { container } = renderEditor()
    await screen.findByText('Klima')
    const ids = Array.from(container.querySelectorAll('[data-action-id]')).map((node) =>
      node.getAttribute('data-action-id'),
    )
    expect(ids).toEqual(
      expect.arrayContaining([
        'vehicleListing.back',
        'vehicleListing.movePhotoUp.ph1',
        'vehicleListing.movePhotoDown.ph2',
        'vehicleListing.excludePhoto.ph1',
        'vehicleListing.includePhoto.ph3',
        'vehicleListing.equipment.eq1.present',
        'vehicleListing.exportAssertion.damageFree.absent',
      ]),
    )
    expect(container.querySelector('[data-action-id="vehicleListing.movePhotoUp.ph1"]')).toBeDisabled()

    fireEvent.click(container.querySelector('[data-action-id="vehicleListing.equipment.eq1.present"]')!)
    expect(mocks.replaceEquipment).toHaveBeenCalledWith({
      selections: [{ option_id: 'eq-1', assertion: 'PRESENT' }],
      free_text_lines: [],
    })
  })
})
