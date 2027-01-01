import {
  accessState,
  authSessionResult,
  brandsResult,
  financeSettingsResult,
  locationTreeResult,
  revenueGroupsResult,
  sectionLoaded,
  updateFinanceSettingsResult,
} from './SettingsPage.test.support.test'

import type { FixtureRole } from '@/access/role-permissions'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { filterPaletteContextActions } from '@/components/global-search/global-search-context-actions'
import { getSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import deCommon from '../../../../locales/de/common.json'
import deInventory from '../../../../locales/de/inventory.json'
import deSettings from '../../../../locales/de/settings.json'
import SettingsPage from './SettingsPage'
// Loaded here, so the first test of a section does not spend its time limit on the import.
import '@/components/settings/FinanceSection'
import '@/components/settings/StorageLocationsSection'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const defaultFinanceData = { lock_date: null as string | null, invoice_prefix: 'RE', next_invoice_number: 1 }

function LocationProbe() {
  const location = useLocation()
  return (
    <>
      <div data-testid='location-pathname'>{location.pathname}</div>
      <div data-testid='location-search'>{location.search}</div>
    </>
  )
}

async function renderSettings(path = '') {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[`/settings${path}`]}>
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
  await sectionLoaded()
  return view
}

const tabNames = deSettings.tabs
const privilegedTabs = [
  [tabNames.legalEntities, 'legal-entities', 'Legal entities tab content'],
  [tabNames.sites, 'sites', 'Sites tab content'],
  [tabNames.vehicleData, 'vehicle-data', 'Vehicle data tab content'],
  [tabNames.marginRules, 'margin-rules', 'Margin rules tab content'],
  [tabNames.dataImport, 'data-import', 'Data import tab content'],
  [tabNames.team, 'team', 'Team tab content'],
  [tabNames.apiKeys, 'api-keys', 'API keys tab content'],
  [tabNames.scanner, 'scanner', 'Scanner tab content'],
  [tabNames.autosign, 'autosign', 'Autosign tab content'],
  [tabNames.auditLogs, 'audit-logs', 'Audit logs tab content'],
] as const

const openTabs = [
  [tabNames.voiceTranslation, 'voice-translation', 'Voice translation tab content'],
  [tabNames.revenueGroups, 'revenue-groups', 'Revenue groups table (0)'],
  [tabNames.brands, 'brands', 'Brands table (0)'],
  [tabNames.employees, 'employees', 'Employees tab content'],
  [tabNames.bays, 'bays', 'Bays tab content'],
  [tabNames.hours, 'hours', 'Hours tab content'],
  [tabNames.labor, 'labor', 'Labor tab content'],
  [tabNames.notifications, 'notifications', 'Notifications tab content'],
] as const

function setRole(role: FixtureRole | null) {
  accessState.role = role
}

function lockDateInput() {
  return screen.getByLabelText(deSettings.finance.fiscal.lockDate)
}

function submitFinanceForm() {
  fireEvent.click(screen.getByRole('button', { name: deSettings.finance.saveChanges }))
}

beforeEach(() => {
  vi.clearAllMocks()
  setRole('ADMIN')
  accessState.without = []
  Object.assign(locationTreeResult, { data: [], isLoading: false })
  authSessionResult.isLoading = false
  Object.assign(financeSettingsResult, { data: { ...defaultFinanceData }, isLoading: false })
  Object.assign(updateFinanceSettingsResult, { isPending: false })
  updateFinanceSettingsResult.mutateAsync.mockResolvedValue(undefined)
  Object.assign(revenueGroupsResult, { data: [], isLoading: false })
  Object.assign(brandsResult, { data: [], isLoading: false })
})

afterEach(() => {
  cleanup()
})

describe('SettingsPage characterization: session and header', () => {
  it('shows only the page loader while the auth session is loading', async () => {
    authSessionResult.isLoading = true
    await renderSettings()

    expect(screen.getByText(deCommon.pageLoader.loading)).toBeVisible()
    expect(screen.queryByRole('heading', { name: deSettings.page.title })).not.toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })

  it('renders the page title without explanatory subtitle or lock-date helper once the session is loaded', async () => {
    await renderSettings()

    expect(screen.getByRole('heading', { level: 1, name: deSettings.page.title })).toBeVisible()
    expect(screen.queryByText(deSettings.page.description)).not.toBeInTheDocument()
    expect(screen.queryByText(deSettings.finance.fiscal.lockDateHint)).not.toBeInTheDocument()
  })
})

describe('SettingsPage characterization: overview visibility by role', () => {
  it.each(['ADMIN', 'OWNER'] as const)('shows every section tile to %s in the documented groups', async (role) => {
    setRole(role)
    await renderSettings()

    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(hrefs).toEqual([
      '/settings/legal-entities',
      '/settings/sites',
      '/settings/brands',
      '/settings/employees',
      '/settings/team',
      '/settings/bays',
      '/settings/hours',
      '/settings/labor',
      '/settings/locations',
      '/settings/vehicle-data',
      '/settings/online-booking',
      '/settings/tyre-storage',
      '/settings/finance',
      '/settings/cash-registers',
      '/settings/revenue-groups',
      '/settings/margin-rules',
      '/settings/assistant',
      '/settings/voice-translation',
      '/settings/data-import',
      '/settings/api-keys',
      '/settings/webhooks',
      '/settings/scanner',
      '/settings/autosign',
      '/settings/audit-logs',
      '/settings/notifications',
    ])
  })

  it.each([['SALES', true], ['TECH', false]] as const)('hides the admin-only tiles from %s (tyre tile: %s); permission-gated tiles follow the read permission (AUT-2142, AUT-2189: voice translation)', async (role, tyreTile) => {
    setRole(role)
    await renderSettings()

    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(hrefs).toEqual([
      ...(tyreTile ? ['/settings/brands', '/settings/employees'] : []),
      ...(tyreTile ? ['/settings/bays', '/settings/hours', '/settings/labor', '/settings/locations', '/settings/tyre-storage'] : []),
      '/settings/finance',
      '/settings/revenue-groups',
      '/settings/notifications',
    ])
  })

  it('treats a member without a role like a non-admin', async () => {
    setRole(null)
    await renderSettings()

    expect(screen.queryByRole('link', { name: new RegExp(tabNames.team) })).not.toBeInTheDocument()
  })
})

describe('SettingsPage scope note (AUT-2155)', () => {
  it.each(['hours', 'bays', 'locations'])('names the active site on /settings/%s', async (value) => {
    setRole('ADMIN')
    await renderSettings(`/${value}`)

    const note = screen.getByTestId('settings-scope-note')
    expect(note).toHaveTextContent(deSettings.scopeNote.site)
    expect(within(note).getByLabelText(deSettings.scopeNote.switchAria)).toBeInTheDocument()
  })

  it.each(['brands', 'labor'])('says /settings/%s applies to all sites', async (value) => {
    setRole('ADMIN')
    await renderSettings(`/${value}`)

    expect(screen.getByTestId('settings-scope-note')).toHaveTextContent(deSettings.scopeNote.tenant)
  })

  it('shows no scope note on tenant-neutral sections', async () => {
    setRole('ADMIN')
    await renderSettings('/finance')

    expect(screen.queryByTestId('settings-scope-note')).not.toBeInTheDocument()
  })
})

describe('SettingsPage characterization: section resolution and redirects', () => {
  it('renders the overview on /settings without opening finance', async () => {
    await renderSettings()

    expect(screen.getByRole('searchbox', { name: deSettings.overview.searchLabel })).toBeVisible()
    expect(screen.queryByLabelText(deSettings.finance.invoicing.prefix)).not.toBeInTheDocument()
  })

  it.each(['?tab=does-not-exist', '/does-not-exist'])(
    'redirects unknown %s to the overview without opening finance',
    async (entry) => {
      await renderSettings(entry)

      await waitFor(() => {
        expect(screen.getByTestId('location-pathname')).toHaveTextContent('/settings')
      })
      expect(screen.getByRole('searchbox', { name: deSettings.overview.searchLabel })).toBeVisible()
      expect(screen.queryByLabelText(deSettings.finance.invoicing.prefix)).not.toBeInTheDocument()
    },
  )

  it.each(openTabs)('opens %s from /settings/%s for an admin', async (label, value, content) => {
    await renderSettings(`/${value}`)

    expect(screen.getByRole('heading', { level: 1, name: label })).toBeVisible()
    expect(screen.getByText(content)).toBeVisible()
  })

  it.each(privilegedTabs)('opens %s from /settings/%s for an admin', async (label, value, content) => {
    await renderSettings(`/${value}`)

    expect(screen.getByRole('heading', { level: 1, name: label })).toBeVisible()
    expect(screen.getByText(content)).toBeVisible()
  })

  it.each(privilegedTabs)(
    'redirects /settings/%s to the overview when the role is not admin or owner',
    async (_label, value, content) => {
      setRole('SALES')
      await renderSettings(`/${value}`)

      await waitFor(() => {
        expect(screen.getByTestId('location-pathname')).toHaveTextContent('/settings')
      })
      expect(screen.queryByText(content)).not.toBeInTheDocument()
      expect(screen.getByRole('searchbox', { name: deSettings.overview.searchLabel })).toBeVisible()
      expect(toast.info).toHaveBeenCalledWith(deSettings.page.sectionRestrictedAdmin, { id: 'settings-section-restricted' })
    },
  )

  it('opens the storage locations section', async () => {
    await renderSettings('/locations')

    expect(screen.getByRole('heading', { level: 1, name: tabNames.locations })).toBeVisible()
    expect(screen.queryByRole('heading', { level: 2, name: tabNames.locations })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: deSettings.storageLocations.add.title })).toBeVisible()
  })
})

describe('SettingsPage characterization: revenue groups and brands tabs', () => {
  it('shows the revenue groups add dialog trigger and the table with the loaded groups', async () => {
    revenueGroupsResult.data = [{ id: 'g1' }, { id: 'g2' }] as never
    await renderSettings('/revenue-groups')

    expect(screen.getByRole('heading', { level: 1, name: tabNames.revenueGroups })).toBeVisible()
    expect(screen.queryByRole('heading', { level: 2, name: tabNames.revenueGroups })).not.toBeInTheDocument()
    expect(screen.queryByText('Erlöse für Buchhaltung und Steuerbericht kategorisieren.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Group' })).toBeVisible()
    expect(screen.getByText('Revenue groups table (2)')).toBeVisible()
  })

  it('WHEN the role lacks finance.revenue_group.create THEN the add button is hidden and the table stays', async () => {
    setRole('DEMO')
    revenueGroupsResult.data = [{ id: 'g1' }] as never
    await renderSettings('/revenue-groups')

    expect(screen.queryByRole('button', { name: '+ Group' })).not.toBeInTheDocument()
    expect(screen.getByText('Revenue groups table (1)')).toBeVisible()
  })

  it('WHEN the role is ACCOUNTING THEN the add button is shown (AUT-2174)', async () => {
    setRole('ACCOUNTING')
    revenueGroupsResult.data = [{ id: 'g1' }] as never
    await renderSettings('/revenue-groups')

    expect(screen.getByRole('button', { name: '+ Group' })).toBeVisible()
  })

  it('WHEN the role is SALES THEN the groups are read-only: no add button (AUT-3473)', async () => {
    setRole('SALES')
    revenueGroupsResult.data = [{ id: 'g1' }] as never
    await renderSettings('/revenue-groups')

    expect(screen.queryByRole('button', { name: '+ Group' })).not.toBeInTheDocument()
    expect(screen.getByText('Revenue groups table (1)')).toBeVisible()
  })

  it('WHEN the revenue groups load THEN a Skeleton is shown instead of the table and a spinner', async () => {
    revenueGroupsResult.isLoading = true
    revenueGroupsResult.data = undefined as never
    const { container } = await renderSettings('/revenue-groups')

    expect(screen.queryByText(/Revenue groups table/)).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(container.querySelector('svg.animate-spin')).toBeNull()
  })

  it('passes an empty list to the revenue groups table when no data is available', async () => {
    revenueGroupsResult.data = undefined as never
    await renderSettings('/revenue-groups')

    expect(screen.getByText('Revenue groups table (0)')).toBeVisible()
  })

  it('shows the brands table with the loaded brands under the single shell heading', async () => {
    brandsResult.data = [{ name: 'Audi' }] as never
    await renderSettings('/brands')

    expect(screen.getByRole('heading', { level: 1, name: tabNames.brands })).toBeVisible()
    expect(screen.queryByRole('heading', { level: 2, name: tabNames.brands })).not.toBeInTheDocument()
    expect(screen.queryByText('Zentral verwaltete Fahrzeugmarken und Teilehersteller.')).not.toBeInTheDocument()
    expect(screen.getByText('Brands table (1)')).toBeVisible()
  })

  it('WHEN the brands load THEN a Skeleton is shown instead of the table, and an empty list without data', async () => {
    brandsResult.isLoading = true
    brandsResult.data = undefined as never
    const { container, unmount } = await renderSettings('/brands')

    expect(screen.queryByText(/Brands table/)).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(container.querySelector('svg.animate-spin')).toBeNull()
    unmount()

    brandsResult.isLoading = false
    await renderSettings('/brands')
    expect(screen.getByText('Brands table (0)')).toBeVisible()
  })

  it('hands the brand picked for editing to the dialog and clears it on close', async () => {
    brandsResult.data = [{ name: 'Audi' }] as never
    await renderSettings('?tab=brands')

    expect(screen.getByText('Editing brand: none')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Audi' }))
    expect(screen.getByText('Editing brand: Audi')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Close brand dialog' }))
    expect(screen.getByText('Editing brand: none')).toBeVisible()
  })
})

describe('SettingsPage characterization: finance export tab by role (AUT-2297)', () => {
  it.each(['ACCOUNTING', 'ADMIN'] as const)('WHEN role %s opens finance THEN the export tab is visible', async (role) => {
    setRole(role)
    await renderSettings('/finance')

    expect(screen.getByRole('tab', { name: deSettings.finance.subTabs.accountingExport })).toBeInTheDocument()
  })

  it('WHEN ACCOUNTING opens the export deep link THEN the export panel is shown, not the fiscal tab', async () => {
    setRole('ACCOUNTING')
    await renderSettings('/finance?subtab=accounting-export&preview=1')

    expect(screen.getByText('Accounting export tab content')).toBeInTheDocument()
    expect(screen.queryByLabelText(deSettings.finance.fiscal.lockDate)).not.toBeInTheDocument()
  })

  it.each(['TECH', 'SALES'] as const)('WHEN role %s has no accounting_export rights THEN no export tab is offered', async (role) => {
    setRole(role)
    await renderSettings('/finance')

    expect(screen.queryByRole('tab', { name: deSettings.finance.subTabs.accountingExport })).not.toBeInTheDocument()
    expect(screen.queryByText('Accounting export tab content')).not.toBeInTheDocument()
  })
})

describe('SettingsPage characterization: finance tab', () => {
  it('WHEN the finance settings load THEN a Skeleton is shown instead of the form and a spinner', async () => {
    financeSettingsResult.isLoading = true
    financeSettingsResult.data = undefined as never
    const { container } = await renderSettings('/finance')

    expect(screen.queryByLabelText(deSettings.finance.invoicing.prefix)).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(container.querySelector('svg.animate-spin')).toBeNull()
  })

  it('fills the form from the loaded settings and shows the lock date as TT.MM.JJJJ', async () => {
    financeSettingsResult.data = { lock_date: '2026-03-31T12:00:00.000Z', invoice_prefix: 'INV', next_invoice_number: 42 }
    await renderSettings('/finance')

    expect(lockDateInput()).toHaveValue('31.03.2026')
    expect(screen.getByLabelText(deSettings.finance.invoicing.prefix)).toHaveValue('INV')
    expect(screen.getByLabelText(deSettings.finance.invoicing.nextNumber)).toHaveValue('42')
  })

  it('shows an empty lock date when none is set', async () => {
    await renderSettings('/finance')

    expect(lockDateInput()).toHaveValue('')
    expect(screen.getByLabelText(deSettings.finance.invoicing.prefix)).toHaveValue('RE')
    expect(screen.getByLabelText(deSettings.finance.invoicing.nextNumber)).toHaveValue('1')
  })

  it('starts with an empty form while no settings are loaded', async () => {
    financeSettingsResult.data = undefined as never
    await renderSettings('/finance')

    expect(lockDateInput()).toHaveValue('')
    expect(screen.getByLabelText(deSettings.finance.invoicing.prefix)).toHaveValue('')
    expect(screen.getByLabelText(deSettings.finance.invoicing.nextNumber)).toHaveValue('0')
  })

  it('renders finance settings fields as read-only and hides the save button for SALES role', async () => {
    setRole('SALES')
    await renderSettings('/finance')

    expect(lockDateInput()).toBeDisabled()
    expect(screen.getByLabelText(deSettings.finance.invoicing.prefix)).toBeDisabled()
    expect(screen.getByLabelText(deSettings.finance.invoicing.nextNumber)).toBeDisabled()
    expect(screen.queryByRole('button', { name: deSettings.finance.saveChanges })).not.toBeInTheDocument()
  })

  it('WHEN ACCOUNTING opens finance THEN the locked fiscal fields say who may change them', async () => {
    setRole('ACCOUNTING')
    await renderSettings('/finance')

    expect(lockDateInput()).toBeDisabled()
    expect(screen.getByTestId('finance-admin-only-hint')).toHaveTextContent(deSettings.finance.fiscal.adminOnlyHint)
  })

  it('WHEN an admin opens finance THEN no admin-only hint is shown', async () => {
    await renderSettings('/finance')

    expect(screen.queryByTestId('finance-admin-only-hint')).not.toBeInTheDocument()
  })

  it('saves edited values after confirming the lock dialog when setting a lock date for the first time', async () => {
    await renderSettings('/finance')

    fireEvent.change(lockDateInput(), { target: { value: '01.05.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.finance.invoicing.prefix), { target: { value: 'AR' } })
    fireEvent.change(screen.getByLabelText(deSettings.finance.invoicing.nextNumber), { target: { value: '77' } })
    submitFinanceForm()

    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deSettings.finance.lockDialog.confirm }))

    await waitFor(() => {
      expect(updateFinanceSettingsResult.mutateAsync).toHaveBeenCalledWith({
        lock_date: '2026-05-01',
        invoice_prefix: 'AR',
        next_invoice_number: 77,
      })
    })
    expect(toast.success).toHaveBeenCalledWith(deSettings.finance.toast.updated)
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })

  it('blocks saving an empty invoice number and shows the field error (AUT-1652)', async () => {
    await renderSettings('/finance')

    fireEvent.change(screen.getByLabelText(deSettings.finance.invoicing.nextNumber), { target: { value: '' } })
    submitFinanceForm()

    expect(await screen.findByText(deSettings.finance.invoicing.nextNumberInvalid)).toBeInTheDocument()
    expect(updateFinanceSettingsResult.mutateAsync).not.toHaveBeenCalled()
  })

  it('shows an error toast when saving fails', async () => {
    updateFinanceSettingsResult.mutateAsync.mockRejectedValueOnce(new Error('boom'))
    await renderSettings('/finance')

    submitFinanceForm()

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(deSettings.finance.toast.updateFailed)
    })
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('disables the submit button while the update is pending', async () => {
    updateFinanceSettingsResult.isPending = true
    await renderSettings('/finance')

    expect(screen.getByRole('button', { name: deSettings.finance.saveChanges })).toBeDisabled()
  })

  it('blocks saving an earlier lock date when one is already set', async () => {
    financeSettingsResult.data = { lock_date: '2026-03-31T12:00:00.000Z', invoice_prefix: 'RE', next_invoice_number: 1 }
    await renderSettings('/finance')

    fireEvent.change(lockDateInput(), { target: { value: '01.02.2026' } })
    submitFinanceForm()

    expect(updateFinanceSettingsResult.mutateAsync).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('blocks clearing the lock date when one is already set', async () => {
    financeSettingsResult.data = { lock_date: '2026-03-31T12:00:00.000Z', invoice_prefix: 'RE', next_invoice_number: 1 }
    await renderSettings('/finance')

    fireEvent.change(lockDateInput(), { target: { value: '' } })
    submitFinanceForm()

    expect(updateFinanceSettingsResult.mutateAsync).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('asks for confirmation on first lock date set and saves only after confirming', async () => {
    financeSettingsResult.data = { lock_date: null, invoice_prefix: 'RE', next_invoice_number: 1 }
    await renderSettings('/finance')

    fireEvent.change(lockDateInput(), { target: { value: '30.06.2026' } })
    submitFinanceForm()

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(deSettings.finance.lockDialog.title)).toBeVisible()
    expect(updateFinanceSettingsResult.mutateAsync).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: deSettings.finance.lockDialog.confirm }))

    await waitFor(() => {
      expect(updateFinanceSettingsResult.mutateAsync).toHaveBeenCalledWith({
        lock_date: '2026-06-30',
      })
    })
  })

  it('asks for confirmation before moving the lock date later and saves only after confirming', async () => {
    financeSettingsResult.data = { lock_date: '2026-03-31T12:00:00.000Z', invoice_prefix: 'RE', next_invoice_number: 1 }
    await renderSettings('/finance')

    fireEvent.change(lockDateInput(), { target: { value: '30.06.2026' } })
    submitFinanceForm()

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(deSettings.finance.lockDialog.title)).toBeVisible()
    expect(within(dialog).getByText(deSettings.finance.lockDialog.description)).toBeVisible()
    expect(updateFinanceSettingsResult.mutateAsync).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: deSettings.finance.lockDialog.confirm }))

    await waitFor(() => {
      expect(updateFinanceSettingsResult.mutateAsync).toHaveBeenCalledWith({
        lock_date: '2026-06-30',
      })
    })
    expect(toast.success).toHaveBeenCalledWith(deSettings.finance.toast.updated)
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })

  it('does not save when the lock date confirmation is cancelled', async () => {
    financeSettingsResult.data = { lock_date: '2026-03-31T12:00:00.000Z', invoice_prefix: 'RE', next_invoice_number: 1 }
    await renderSettings('/finance')

    fireEvent.change(lockDateInput(), { target: { value: '30.06.2026' } })
    submitFinanceForm()

    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deCommon.actions.cancel }))

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
    expect(updateFinanceSettingsResult.mutateAsync).not.toHaveBeenCalled()
  })

  it('keeps the confirmation dialog open and shows an error toast when the confirmed save fails', async () => {
    financeSettingsResult.data = { lock_date: '2026-03-31T12:00:00.000Z', invoice_prefix: 'RE', next_invoice_number: 1 }
    updateFinanceSettingsResult.mutateAsync.mockRejectedValueOnce(new Error('boom'))
    await renderSettings('/finance')

    fireEvent.change(lockDateInput(), { target: { value: '30.06.2026' } })
    submitFinanceForm()

    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deSettings.finance.lockDialog.confirm }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(deSettings.finance.toast.updateFailed)
    })
    expect(toast.success).not.toHaveBeenCalled()
  })

})

describe('SettingsPage characterization: finance sub tabs', () => {
  it('shows the fiscal form first and the accounting export sub tab for admins', async () => {
    await renderSettings('/finance')

    const subTabList = screen.getAllByRole('tablist')[0]
    const labels = within(subTabList).getAllByRole('tab').map((tab) => tab.textContent)
    expect(labels).toEqual([deSettings.finance.subTabs.fiscal, deSettings.finance.subTabs.accountingExport])
  })

  it('hides the accounting export sub tab for non-admins', async () => {
    setRole('SALES')
    await renderSettings('/finance')

    const subTabList = screen.getAllByRole('tablist')[0]
    const labels = within(subTabList).getAllByRole('tab').map((tab) => tab.textContent)
    expect(labels).toEqual([deSettings.finance.subTabs.fiscal])
  })
})

describe('SettingsPage characterization: accounting export sub tab', () => {
  it('switches to the accounting export panel inside the finance tab', async () => {
    await renderSettings('/finance')

    fireEvent.click(screen.getByRole('tab', { name: deSettings.finance.subTabs.accountingExport }))

    expect(screen.getByText('Accounting export tab content')).toBeVisible()
    expect(screen.queryByLabelText(deSettings.finance.invoicing.prefix)).not.toBeInTheDocument()
  })

  it('opens the accounting export panel on the export profile deep link (AUT-852)', async () => {
    await renderSettings('?tab=finance&subtab=accounting-export')

    expect(await screen.findByText('Accounting export tab content')).toBeVisible()
    expect(screen.queryByLabelText(deSettings.finance.invoicing.prefix)).not.toBeInTheDocument()
  })
})

describe('SettingsPage: storage locations follow stock.location.manage (AUT-2142)', () => {
  const location = { id: 'loc-1', name: 'Hauptlager', code: 'HL', type: 'warehouse', children: [] as never[] }

  it('WHEN the member reads but cannot manage locations THEN no create card, no delete button, read-only hint', async () => {
    setRole('SALES')
    accessState.without = ['stock.location.manage']
    Object.assign(locationTreeResult, { data: [location] })
    await renderSettings('/locations')

    expect(screen.getByText('Hauptlager')).toBeVisible()
    expect(screen.queryByText(deSettings.storageLocations.add.title)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Lagerort Hauptlager/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Lagerort Hauptlager .* bearbeiten/ })).not.toBeInTheDocument()
    expect(screen.getByTestId('settings-read-only-hint')).toHaveTextContent(deSettings.page.readOnly)
  })

  it('WHEN the member can manage locations THEN create card and delete button show without hint', async () => {
    setRole('SALES')
    Object.assign(locationTreeResult, { data: [location] })
    await renderSettings('/locations')

    expect(screen.getAllByText(deSettings.storageLocations.add.title).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /Lagerort Hauptlager .* löschen/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /Lagerort Hauptlager .* bearbeiten/ })).toBeVisible()
    expect(screen.queryByTestId('settings-read-only-hint')).not.toBeInTheDocument()
  })

  it('WHEN edit is clicked THEN the edit dialog opens (AUT-2163)', async () => {
    setRole('SALES')
    Object.assign(locationTreeResult, { data: [location] })
    await renderSettings('/locations')

    fireEvent.click(screen.getByRole('button', { name: /Lagerort Hauptlager .* bearbeiten/ }))
    expect(screen.getByRole('dialog', { name: deSettings.storageLocations.edit.title })).toBeVisible()
  })
})

describe('SettingsPage: bin labels (AUT-3144)', () => {
  const bin = { id: 'bin-1', name: 'Regal A, Fach 1', code: 'R1-1', type: 'bin', children: [] as never[] }
  const warehouse = { id: 'loc-1', name: 'Hauptlager', code: 'HL', type: 'warehouse', children: [bin] }

  const openLocations = async (canManage: boolean) => {
    setRole('SALES')
    if (!canManage) accessState.without = ['stock.location.manage']
    Object.assign(locationTreeResult, { data: [warehouse] })
    await renderSettings('/locations')
  }

  const expectBinLabel = () => {
    expect(screen.getByRole('dialog', { name: deInventory.labels.title })).toBeVisible()
    const sheet = screen.getByTestId('stock-label-sheet')
    expect(sheet.querySelectorAll('.stock-label')).toHaveLength(1)
    expect(sheet).toHaveTextContent('R1-1')
    expect(sheet).toHaveTextContent('Regal A, Fach 1')
    expect(within(sheet).getByTestId('stock-label-barcode')).toHaveAttribute('data-code', 'R1-1')
  }

  it.each([true, false])('WHEN the print button of a bin is clicked (manage: %s) THEN its label opens', async (canManage) => {
    await openLocations(canManage)
    fireEvent.click(screen.getByRole('button', { name: 'Etikett für Regal A, Fach 1 (R1-1) drucken' }))
    expectBinLabel()
  })

  it.each([true, false])('WHEN the bin is picked in Cmd+K (manage: %s) THEN its label opens', async (canManage) => {
    await openLocations(canManage)
    const [entry] = getSelectionPaletteSection()!.items
    expect(entry.label).toBe(deSettings.storageLocations.printLabel)
    expect(filterPaletteContextActions([entry], 'r1-1')).toHaveLength(1)
    expect(entry.children!.map((child) => child.label)).toEqual(['R1-1 — Regal A, Fach 1'])
    act(() => entry.children![0].onSelect())
    expectBinLabel()
  })
})
