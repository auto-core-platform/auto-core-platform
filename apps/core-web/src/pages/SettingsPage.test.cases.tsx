import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import deCommon from '../../../../locales/de/common.json'
import deSettings from '../../../../locales/de/settings.json'
import SettingsPage from './SettingsPage'
// Loaded here, so the first test does not spend its time limit on the import.
import '@/components/settings/StorageLocationsSection'
import { accessState, authSessionResult, createLocationResult, locationTreeResult } from './SettingsPage.test.support.test'

vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('sonner')>()),
  toast: Object.assign(vi.fn(), { info: vi.fn(), success: vi.fn(), error: vi.fn() }),
}))

function LocationProbe() {
  const location = useLocation()
  return (
    <>
      <div data-testid='location-pathname'>{location.pathname}</div>
      <div data-testid='location-search'>{location.search}</div>
      <div data-testid='location-hash'>{location.hash}</div>
    </>
  )
}

function renderSettingsRouter(initialEntry: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path='/settings'
          element={
            <>
              <SettingsPage />
              <LocationProbe />
            </>
          }
        />
        <Route
          path='/settings/:section'
          element={
            <>
              <SettingsPage />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  accessState.role = 'ADMIN'
  authSessionResult.data = { activeSiteId: 'site-graz' }
  authSessionResult.isLoading = false
})

describe('SettingsPage overview & subpage routing (AUT-1051)', () => {
  it('renders the grouped overview on /settings without tab strip or select', () => {
    renderSettingsRouter('/settings')

    expect(screen.queryByTestId('settings-tab-strip')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-section-select')).not.toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: deSettings.overview.searchLabel })).toBeVisible()
    expect(screen.getByRole('heading', { level: 2, name: deSettings.groups.company })).toBeVisible()
  })

  it('opens a section subpage when clicking a tile with breadcrumb and back link', async () => {
    renderSettingsRouter('/settings')

    fireEvent.click(screen.getByRole('link', { name: new RegExp(deSettings.tabs.hours) }))

    await waitFor(() => {
      expect(screen.getByTestId('location-pathname')).toHaveTextContent('/settings/hours')
    })
    expect(await screen.findByText('Hours tab content')).toBeVisible()
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(breadcrumb).toHaveTextContent(deSettings.page.title)
    expect(breadcrumb).toHaveTextContent(deSettings.tabs.hours)
    expect(screen.getByRole('link', { name: deSettings.page.backToOverview })).toHaveAttribute('href', '/settings')
    expect(screen.queryByTestId('settings-tab-strip')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-section-select')).not.toBeInTheDocument()
  })

  it('WHEN the code of a section is still loading THEN header and a loading card show first, for every new section (AUT-4944)', async () => {
    // React keeps loaded code for the whole file, so these two sections are opened nowhere else in it.
    renderSettingsRouter('/settings/bays')

    expect(screen.getByRole('heading', { level: 1, name: deSettings.tabs.bays })).toBeVisible()
    expect(screen.getByTestId('settings-section-loading')).toHaveTextContent(deCommon.shell.loading)
    expect(await screen.findByText('Bays tab content')).toBeVisible()
    expect(screen.queryByTestId('settings-section-loading')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: deSettings.page.backToOverview }))
    fireEvent.click(screen.getByRole('link', { name: new RegExp(deSettings.tabs.team) }))
    expect(screen.queryByText('Bays tab content')).not.toBeInTheDocument()
    expect(screen.getByTestId('settings-section-loading')).toBeVisible()
    expect(await screen.findByText('Team tab content')).toBeVisible()
  })

  it('redirects /settings?tab=hours to /settings/hours', async () => {
    renderSettingsRouter('/settings?tab=hours')

    await waitFor(() => {
      expect(screen.getByTestId('location-pathname')).toHaveTextContent('/settings/hours')
    })
    expect(await screen.findByText('Hours tab content')).toBeVisible()
  })

  it('redirects /settings?tab=data-import&entity=SUPPLIER_PRICE_LIST&vendorId=v-1 preserving extra params and hash', async () => {
    renderSettingsRouter('/settings?tab=data-import&entity=SUPPLIER_PRICE_LIST&vendorId=v-1#step-2')

    await waitFor(() => {
      expect(screen.getByTestId('location-pathname')).toHaveTextContent('/settings/data-import')
    })
    expect(screen.getByTestId('location-search')).toHaveTextContent('?entity=SUPPLIER_PRICE_LIST&vendorId=v-1')
    expect(screen.getByTestId('location-hash')).toHaveTextContent('#step-2')
    expect(await screen.findByText('Data import tab content')).toBeVisible()
  })

  it.each(['/settings?tab=does-not-exist', '/settings/does-not-exist'])(
    'redirects unknown %s to the overview, not finance',
    async (entry) => {
      renderSettingsRouter(entry)

      await waitFor(() => {
        expect(screen.getByTestId('location-pathname')).toHaveTextContent('/settings')
        expect(screen.getByTestId('location-search')).toHaveTextContent('')
      })
      expect(screen.getByRole('searchbox', { name: deSettings.overview.searchLabel })).toBeVisible()
      expect(screen.queryByLabelText(deSettings.finance.invoicing.prefix)).not.toBeInTheDocument()
    },
  )

  it.each(['/settings/audit-logs', '/settings?tab=audit-logs'])(
    'redirects non-admin from %s to the overview without rendering admin content',
    async (entry) => {
      accessState.role = 'SALES'
      renderSettingsRouter(entry)

      await waitFor(() => {
        expect(screen.getByTestId('location-pathname')).toHaveTextContent('/settings')
      })
      expect(screen.queryByText('Audit logs tab content')).not.toBeInTheDocument()
      expect(screen.getByRole('searchbox', { name: deSettings.overview.searchLabel })).toBeVisible()
    },
  )

  it.each([
    ['unknown section', 'ADMIN', '/settings/does-not-exist'],
    ['admin, custom fields off', 'ADMIN', '/settings/custom-fields'],
    ['admin, webhooks off', 'ADMIN', '/settings/webhooks'],
    ['mechanic, tyre storage hidden', 'TECH', '/settings/tyre-storage'],
  ] as const)('AUT-1844: no admin-only hint for %s', async (_label, role, path) => {
    accessState.role = role
    vi.mocked(toast.info).mockClear()
    renderSettingsRouter(path)
    await waitFor(() => {
      expect(screen.getByTestId('location-pathname')).toHaveTextContent('/settings')
    })
    expect(toast.info).not.toHaveBeenCalled()
  })
})

describe('SettingsPage storage locations: Kundenlager (AUT-2088)', () => {
  it('creates a location of type customer_storage from the type select', async () => {
    accessState.role = 'ADMIN'
    createLocationResult.mutateAsync.mockReset().mockResolvedValue({})
    locationTreeResult.data = [{ id: 'wh-1', name: 'Lager wh-1', code: 'WH-1', type: 'warehouse', children: [] }]
    renderSettingsRouter('/settings/locations')
    const form = deSettings.storageLocations.form
    fireEvent.change(await screen.findByLabelText(form.name), { target: { value: 'Reifenregal A' } })
    fireEvent.change(screen.getByLabelText(form.code), { target: { value: 'RL-A' } })
    fireEvent.click(screen.getByRole('combobox', { name: form.type }))
    fireEvent.click(await screen.findByRole('option', { name: deSettings.storageLocations.types.customer_storage }))
    fireEvent.click(screen.getByRole('combobox', { name: new RegExp(form.parent) }))
    fireEvent.click(await screen.findByRole('option', { name: /Lager wh-1/ }))
    fireEvent.click(screen.getByRole('button', { name: form.submit }))
    await waitFor(() => expect(createLocationResult.mutateAsync).toHaveBeenCalledWith({
      name: 'Reifenregal A', code: 'RL-A', type: 'customer_storage', parentId: 'wh-1',
    }))
    locationTreeResult.data = []
  })
})

describe('SettingsPage storage locations: Bereitstellungsbehälter (AUT-2044)', () => {
  const warehouse = (id: string) => ({ id, name: `Lager ${id}`, code: id.toUpperCase(), type: 'warehouse', children: [] })
  beforeEach(() => { locationTreeResult.data = [warehouse('wh-1')] })
  afterEach(() => { locationTreeResult.data = [] })

  const selectTote = async () => {
    const form = deSettings.storageLocations.form
    fireEvent.change(await screen.findByLabelText(form.name), { target: { value: 'Behälter' } })
    fireEvent.change(screen.getByLabelText(form.code), { target: { value: 'TOTE' } })
    fireEvent.click(screen.getByRole('combobox', { name: form.type }))
    fireEvent.click(await screen.findByRole('option', { name: deSettings.storageLocations.types.staging_tote }))
  }

  it('creates a single staging_tote', async () => {
    accessState.role = 'ADMIN'
    createLocationResult.mutateAsync.mockReset().mockResolvedValue({})
    renderSettingsRouter('/settings/locations')
    await selectTote()
    fireEvent.click(screen.getByRole('button', { name: deSettings.storageLocations.form.submit }))
    await waitFor(() => expect(createLocationResult.mutateAsync).toHaveBeenCalledWith({
      name: 'Behälter', code: 'TOTE', type: 'staging_tote', parentId: 'wh-1',
    }))
  })

  it('creates a numbered series of staging totes', async () => {
    accessState.role = 'ADMIN'
    createLocationResult.mutateAsync.mockReset().mockResolvedValue({})
    renderSettingsRouter('/settings/locations')
    await selectTote()
    const series = deSettings.storageLocations.series
    fireEvent.click(screen.getByLabelText(series.toggle))
    fireEvent.change(screen.getByLabelText(series.to), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: series.submit }))
    await waitFor(() => expect(createLocationResult.mutateAsync).toHaveBeenCalledTimes(3))
    expect(createLocationResult.mutateAsync).toHaveBeenLastCalledWith({
      name: 'Behälter 003', code: 'TOTE-003', type: 'staging_tote', parentId: 'wh-1',
    })
  })

  it('rejects an invalid series range without calling the API', async () => {
    accessState.role = 'ADMIN'
    createLocationResult.mutateAsync.mockReset().mockResolvedValue({})
    renderSettingsRouter('/settings/locations')
    await selectTote()
    const series = deSettings.storageLocations.series
    fireEvent.click(screen.getByLabelText(series.toggle))
    fireEvent.change(screen.getByLabelText(series.to), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: series.submit }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(createLocationResult.mutateAsync).not.toHaveBeenCalled()
  })

  it('blocks submit with a hint while several warehouses exist and none is chosen', async () => {
    accessState.role = 'ADMIN'
    locationTreeResult.data = [warehouse('wh-1'), warehouse('wh-2')]
    createLocationResult.mutateAsync.mockReset().mockResolvedValue({})
    renderSettingsRouter('/settings/locations')
    await selectTote()
    expect(screen.getByText('Pflicht. Erlaubt: Lager.')).toBeVisible()
    expect(screen.getByRole('button', { name: deSettings.storageLocations.form.submit })).toBeDisabled()
    expect(createLocationResult.mutateAsync).not.toHaveBeenCalled()
  })
})
