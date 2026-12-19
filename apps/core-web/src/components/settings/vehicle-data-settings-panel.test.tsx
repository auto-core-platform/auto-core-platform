import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.unmock('@/components/settings/vehicle-data-settings-panel')

import deCommon from '../../../../../locales/de/common.json'
import deSettings from '../../../../../locales/de/settings.json'
import { VehicleDataSettingsPanel } from './vehicle-data-settings-panel'

const { mocks, defaultSettings } = vi.hoisted(() => {
  const defaultSettings = {
    id: 'settings-1',
    defaultIdentityAdapterId: null,
    defaultPartsAftermarketAdapterId: 'sandbox-aftermarket-parts',
    defaultLaborAftermarketAdapterId: 'sandbox-aftermarket-labor',
    defaultLaborCategoryId: 'labor-cat-1',
    defaultLaborCategory: {
      id: 'labor-cat-1',
      name: 'General Workshop',
      defaultHourlyRate: 95,
    },
    awMinutes: 6,
    hasIdentityCredential: false,
    hasPartsAftermarketCredential: true,
    hasLaborAftermarketCredential: false,
    oemConcerns: [
      {
        code: 'BMW' as const,
        partsAdapterId: 'sandbox-oem-bmw-parts',
        laborAdapterId: 'sandbox-oem-bmw-labor',
        hasPartsCredential: false,
        hasLaborCredential: false,
        awMinutes: null,
        memberMakes: [{ id: 1, name: 'BMW' }],
      },
      {
        code: 'MERCEDES' as const,
        partsAdapterId: 'sandbox-oem-mercedes-parts',
        laborAdapterId: 'sandbox-oem-mercedes-labor',
        hasPartsCredential: false,
        hasLaborCredential: false,
        awMinutes: null,
        memberMakes: [{ id: 2, name: 'Mercedes-Benz' }],
      },
      {
        code: 'STELLANTIS' as const,
        partsAdapterId: 'sandbox-oem-stellantis-parts',
        laborAdapterId: 'sandbox-oem-stellantis-labor',
        hasPartsCredential: true,
        hasLaborCredential: true,
        awMinutes: 5,
        memberMakes: [
          { id: 3, name: 'Peugeot' },
          { id: 4, name: 'Citroën' },
          { id: 5, name: 'Opel' },
          { id: 6, name: 'Fiat' },
          { id: 7, name: 'Jeep' },
        ],
      },
    ],
    updatedAt: '2026-08-31T10:00:00.000Z',
  }

  const mocks = {
    role: 'ADMIN' as FixtureRole,
    settings: defaultSettings,
    isSettingsError: false,
    refetchSettings: vi.fn(),
    updateSettingsMutateAsync: vi.fn(),
    testMutateAsync: vi.fn(),
    laborCategories: {
      data: [
        {
          id: 'labor-cat-1',
          name: 'General Workshop',
          children: [],
        },
      ],
    },
  }

  return { mocks, defaultSettings }
})

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mocks.role),
}))

vi.mock('@/api/useCatalogProviderSettings', () => ({
  useCatalogProviderSettings: () => ({
    data: mocks.settings,
    isLoading: false,
    isError: mocks.isSettingsError,
    refetch: mocks.refetchSettings,
  }),
  useUpdateCatalogProviderSettings: () => ({
    mutateAsync: mocks.updateSettingsMutateAsync,
    isPending: false,
  }),
  useTestCatalogProviderConnection: () => ({
    mutateAsync: mocks.testMutateAsync,
    isPending: false,
  }),
}))

vi.mock('@/api/labor', () => ({
  useLaborCategories: () => ({
    data: { data: mocks.laborCategories.data },
    isLoading: false,
  }),
  flattenLaborCategories: (response?: { data?: { id: string; name: string; children: { id: string; name: string }[] }[] }) =>
    response?.data?.flatMap((category) => [
      { id: category.id, name: category.name },
      ...category.children.map((child) => ({
        id: child.id,
        name: `${category.name} › ${child.name}`,
      })),
    ]) ?? [],
}))

vi.mock('@/components/BrandMultiSelect', () => ({
  BrandMultiSelect: ({
    value,
    onChange,
    ariaLabel,
    disabled,
  }: {
    value: number[]
    onChange: (brandIds: number[]) => void
    ariaLabel?: string
    disabled?: boolean
  }) => (
    <input
      aria-label={ariaLabel}
      disabled={disabled}
      value={value.join(',')}
      onChange={(event) => {
        const nextValue = event.target.value
          .split(',')
          .map((entry) => Number.parseInt(entry, 10))
          .filter((entry) => !Number.isNaN(entry))
        onChange(nextValue)
      }}
    />
  ),
}))

function renderTab() {
  return render(
    <MemoryRouter>
      <VehicleDataSettingsPanel />
    </MemoryRouter>,
  )
}

describe('VehicleDataSettingsPanel', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    mocks.role = 'ADMIN'
    mocks.settings = defaultSettings
    mocks.isSettingsError = false
    mocks.refetchSettings.mockReset()
    mocks.updateSettingsMutateAsync.mockReset()
    mocks.testMutateAsync.mockReset()
    mocks.updateSettingsMutateAsync.mockResolvedValue(defaultSettings)
  })

  it('renders catalog defaults and Stellantis member makes for admins', () => {
    renderTab()

    expect(screen.getByText(deSettings.vehicleData.catalog.title)).toBeInTheDocument()
    expect(screen.getByText(deSettings.vehicleData.oemConcerns.title)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.vehicleData.saveChanges })).toBeInTheDocument()
    expect(screen.getByLabelText(deSettings.vehicleData.oemConcerns.memberMakesAria.replace('{{concern}}', 'Stellantis'))).toHaveValue('3,4,5,6,7')
    expect(screen.getByText(deSettings.vehicleData.catalog.badges.parts)).toBeInTheDocument()
    expect(screen.getByText(deSettings.vehicleData.oemConcerns.partsCredential)).toBeInTheDocument()
  })

  it('renders no help paragraphs under the section titles', () => {
    renderTab()

    expect(screen.getByText(deSettings.vehicleData.catalog.title)).toBeInTheDocument()
    expect(screen.queryByText(/Gilt für Katalog-Positionen/)).not.toBeInTheDocument()
    expect(screen.queryByText(/teilen sich eigene AW-Minuten/)).not.toBeInTheDocument()
  })

  it.each([
    deSettings.vehicleData.catalog.defaultLaborCategoryInfoAria,
    deSettings.vehicleData.catalog.adapterInfoAria.replace('{{name}}', deSettings.vehicleData.catalog.identityAdapter),
    deSettings.vehicleData.catalog.adapterInfoAria.replace('{{name}}', deSettings.vehicleData.catalog.partsAdapter),
    deSettings.vehicleData.catalog.adapterInfoAria.replace('{{name}}', deSettings.vehicleData.catalog.laborAdapter),
    deSettings.vehicleData.catalog.awMinutesInfoAria,
    deSettings.vehicleData.oemConcerns.infoAria,
  ])('offers the field hint button "%s"', (name) => {
    renderTab()

    expect(screen.getByRole('button', { name })).toBeInTheDocument()
  })

  it('saves updated settings for admins', async () => {
    renderTab()

    fireEvent.change(document.querySelector('#vehicle-aw-minutes') as HTMLInputElement, {
      target: { value: '8' },
    })

    fireEvent.click(screen.getByRole('button', { name: deSettings.vehicleData.saveChanges }))

    await waitFor(() => {
      expect(mocks.updateSettingsMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          awMinutes: 8,
          oemConcerns: expect.arrayContaining([
            expect.objectContaining({
              code: 'STELLANTIS',
              memberBrandIds: [3, 4, 5, 6, 7],
            }),
          ]),
        }),
      )
    })
  })

  it('shows the concern value, the tenant fallback and a live example', () => {
    renderTab()

    expect(screen.getByLabelText(deSettings.vehicleData.oemConcerns.awMinutes, { selector: '#vehicle-aw-minutes-STELLANTIS' })).toHaveValue(5)
    expect(screen.getByTestId('vehicle-aw-minutes-STELLANTIS-example')).toHaveTextContent('1 AW = 5 Min. → 12 AW = 1 h')
    expect(screen.getByTestId('vehicle-aw-minutes-example')).toHaveTextContent('1 AW = 6 Min. → 12 AW = 1,2 h')
    const bmw = document.querySelector('#vehicle-aw-minutes-BMW') as HTMLInputElement
    expect(bmw).toHaveValue(null)
    expect(bmw.placeholder).toBe('Standard (6)')
    expect(screen.queryByTestId('vehicle-aw-minutes-BMW-example')).not.toBeInTheDocument()
  })

  it('saves a concern override and resets an empty one to the default', async () => {
    renderTab()

    fireEvent.change(document.querySelector('#vehicle-aw-minutes-BMW') as HTMLInputElement, { target: { value: '7' } })
    fireEvent.change(document.querySelector('#vehicle-aw-minutes-STELLANTIS') as HTMLInputElement, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.vehicleData.saveChanges }))

    await waitFor(() => {
      expect(mocks.updateSettingsMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          oemConcerns: expect.arrayContaining([
            expect.objectContaining({ code: 'BMW', awMinutes: 7 }),
            expect.objectContaining({ code: 'STELLANTIS', awMinutes: null }),
          ]),
        }),
      )
    })
  })

  it('rejects an invalid concern value without saving', () => {
    renderTab()

    const input = document.querySelector('#vehicle-aw-minutes-BMW') as HTMLInputElement
    fireEvent.change(input, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.vehicleData.saveChanges }))

    expect(input.validity.valid).toBe(false)
    expect(mocks.updateSettingsMutateAsync).not.toHaveBeenCalled()
  })

  it('does not fetch or save for TECH users', () => {
    mocks.role = 'TECH'
    renderTab()

    expect(screen.getByText(deSettings.vehicleData.noAccess)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deSettings.vehicleData.saveChanges })).not.toBeInTheDocument()
  })

  it('offers retry that refetches when the settings load fails', () => {
    mocks.isSettingsError = true
    renderTab()

    expect(screen.getByText(deSettings.vehicleData.loadFailed)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.retry }))

    expect(mocks.refetchSettings).toHaveBeenCalledTimes(1)
  })

  it('warns that catalog search needs an identity adapter and shows no developer names', () => {
    renderTab()

    expect(screen.getByText(deSettings.vehicleData.catalog.dependentIdentity)).toBeInTheDocument()
    expect(screen.getByTestId('integration-status-badge')).toHaveTextContent(
      deSettings.integration.status.notConfigured,
    )
    expect(screen.queryByText(/Sandbox/)).not.toBeInTheDocument()
  })

  it('tests the connection and shows plain-language results per adapter', async () => {
    mocks.testMutateAsync.mockResolvedValue({
      checkedAt: '2026-12-11T10:00:00.000Z',
      checks: [
        { slot: 'identity', adapterId: null, status: 'not_configured', code: 'not_configured' },
        { slot: 'partsAftermarket', adapterId: 'sandbox-aftermarket-parts', status: 'ok', code: 'ok' },
        { slot: 'laborAftermarket', adapterId: 'gone', status: 'error', code: 'adapter_unknown' },
      ],
    })
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.integration.test }))

    expect(await screen.findByText(deSettings.integration.result.adapter_unknown)).toBeInTheDocument()
    expect(screen.queryByText(/Verbindung funktioniert/)).not.toBeInTheDocument()
    expect(screen.getByTestId('integration-status-badge')).toHaveTextContent(
      deSettings.integration.status.error,
    )
  })

  it('shows a plain error when the test request itself fails', async () => {
    mocks.testMutateAsync.mockRejectedValue(new Error('boom'))
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.integration.test }))

    expect(await screen.findByText(deSettings.integration.result.test_request_failed)).toBeInTheDocument()
  })

  it('disables the test while there are unsaved changes', () => {
    renderTab()

    fireEvent.change(document.querySelector('#vehicle-aw-minutes') as HTMLInputElement, {
      target: { value: '9' },
    })

    expect(screen.getByRole('button', { name: deSettings.integration.test })).toBeDisabled()
    expect(screen.getByText(deSettings.integration.saveFirst)).toBeInTheDocument()
  })
})
