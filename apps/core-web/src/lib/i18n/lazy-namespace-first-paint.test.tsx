import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { accessForRole } from '@/access/test-access'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useWorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { useDueTyreSets, useTyreSet, useTyreSetsByCustomer, useTyreSetsByVehicle } from '@/api/tyre-storage'
import { useTyreSetListState } from '@/api/tyre-storage-list'
import { useLocations } from '@/api/locations'
import * as purchaseApi from '@/api/usePurchaseInvoices'
import { usePurchaseInvoiceListState } from '@/api/purchase-invoice-list'
import { useVehicleStockListState } from '@/api/vehicle-stock-list'
import { LazyNamespaceLayout } from '@/features/i18n/LazyNamespaceLayout'
import TyreStorageListPage from '@/pages/tyre-storage/TyreStorageListPage'
import WorkshopKpiReportsPage from '@/pages/reports/WorkshopKpiReportsPage'
import SettingsPage from '@/pages/SettingsPage'
import VehicleStockList from '@/pages/vehicle-stock/VehicleStockList'
import PurchaseBillsPage from '@/pages/purchase-bills/PurchaseBillsPage'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { CustomerContactCard } from '@/pages/customers/CustomerContactCard'
import { VehicleInfoCard } from '@/pages/vehicles/VehicleInfoCard'
import { WorkshopOrderTyreSetsEmbed } from '@/pages/workshop/WorkshopOrderDetails'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { useInvoiceSettlement } from '@/api/useInvoiceSettlement'
import { renderInvoicePayments } from '@/test/invoice-payments-on-page'
import * as customersApi from '@/api/customers'
import deInventory from '../../../../../locales/de/inventory.json'
import deReports from '../../../../../locales/de/reports.json'
import deSettings from '../../../../../locales/de/settings.json'
import deFinance from '../../../../../locales/de/finance.json'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { deCustomers } from '@/test/de-customers'
import TyreSetDetailPage from '@/pages/tyre-storage/TyreSetDetailPage'
import DashboardPage from '@/pages/DashboardPage'
import { changeUiLanguage, ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import * as initI18n from '@/lib/i18n/init-i18n'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import deCommon from '../../../../../locales/de/common.json'
import { stripLazyNamespacesForTest } from '@/test/lazy-namespace-test-helpers'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { DashboardWidgetsProvider } from '@/features/dashboard-widgets/DashboardWidgetsProvider'

vi.mock('@/api/auth-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/auth-session')>()
  return { ...actual, useAuthSession: vi.fn() }
})
vi.mock('@/components/settings/useSettingsSetupStatus', () => ({
  useSettingsSetupStatus: () => ({ steps: [], hints: {} }),
}))
// The dashboard asks for the sites too (AUT-2851): like the real hook, always a query object.
vi.mock('@/api/sites', () => ({ useMySites: vi.fn(() => ({ data: undefined })) }))
vi.mock('@/api/workshop-kpi-reports', () => ({ useWorkshopKpiReport: vi.fn() }))
vi.mock('@/api/workshop-kpi-targets', () => ({ useWorkshopKpiTargets: () => ({ data: undefined }) }))
vi.mock('@/api/tyre-disposal', () => ({
  useTyreDisposal: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
}))
vi.mock('@/api/tyre-storage', () => ({
  useDueTyreSets: vi.fn(),
  useTyreSet: vi.fn(),
  useTyreSetsByVehicle: vi.fn(),
  useTyreSetsByCustomer: vi.fn(),
  useTyreSetAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateTyreSet: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTyreSet: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTyreBinOccupancy: () => ({ data: undefined }),
  useTyreStorageSettings: () => ({ data: undefined }),
  useBillTyreStorageFee: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/tyre-storage-list', () => ({ useTyreSetListState: vi.fn() }))
vi.mock('@/api/customers')
vi.mock('@/pages/vehicles/useVehicleDetailMutations', () => ({
  useVehicleFieldSaves: () => ({
    saveVehicleField: vi.fn(),
    saveRegulatoryField: vi.fn(),
    failures: [],
    retry: vi.fn(),
    dismiss: vi.fn(),
  }),
}))
vi.mock('@/components/vehicles/VehiclePickerlSection', () => ({ VehiclePickerlSection: () => null }))
vi.mock('@/components/vehicles/NovaPreviewPanel', () => ({ NovaPreviewPanel: () => null }))
vi.mock('@/components/vehicles/VehicleRegulatorySection', () => ({ VehicleRegulatorySection: () => null }))
vi.mock('@/components/vehicles/VehicleGewaehrleistungSection', () => ({ VehicleGewaehrleistungSection: () => null }))
vi.mock('@/features/tyre-storage/TyreSetFormDialog', () => ({
  TyreSetFormDialog: () => null,
}))
vi.mock('@/features/actions/use-action-access', () => ({
  useActionAccess: () => accessForRole('ADMIN'),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/locations', () => ({ useLocations: vi.fn() }))
vi.mock('@/api/register-payments', () => ({ useRegisterPayments: () => ({ data: undefined }) }))
vi.mock('@/api/usePurchaseInvoices')
vi.mock('@/api/vehicle-stock-list', () => ({ useVehicleStockListState: vi.fn() }))
vi.mock('@/api/purchase-invoice-list', () => ({ usePurchaseInvoiceListState: vi.fn() }))
vi.mock('@/features/onboarding-checklist/OnboardingChecklist', () => ({
  OnboardingChecklist: () => null,
}))
vi.mock('@/components/dashboard/DashboardKpiRow', () => ({
  DashboardKpiRow: () => null,
}))
vi.mock('@/features/dashboard-widgets/DashboardWidgetsGrid', () => ({
  DashboardWidgetsGrid: () => null,
}))
vi.mock('@/api/useInvoiceSettlement', () => ({
  useCancelFiscalReceipt: () => ({ mutate: vi.fn(), isPending: false }),
  useInvoiceSettlement: vi.fn(),
  useRecordSettlement: () => ({ mutate: vi.fn(), isPending: false }),
  useReconcileSettlement: () => ({ mutate: vi.fn(), isPending: false }),
  SettlementMutationError: class extends Error {},
  settlementSuccessToastMessageKey: () => undefined,
}))

const EMBED_CUSTOMER = {
  id: 'customer-1',
  type: 'COMPANY',
  legacy_ids: [],
  company_name: 'Acme GmbH',
  first_name: 'Max',
  last_name: 'Muster',
  email: 'max@example.test',
  phone: '+43 660 1234567',
  vat_id: 'ATU12345678',
  address_street: 'Hauptstrasse 1',
  address_zip: '1010',
  address_city: 'Wien',
  address_country: 'AT',
} as const

const EMBED_VEHICLE = {
  id: 'veh-1',
  year: 2020,
  make: 'Audi',
  model: 'A4',
  vin: 'VIN123',
  plate: 'W-12345',
  engine_code: 'ABC',
  legacy_ids: [],
  customer: { id: 'customer-1' },
  sales: [],
  pickerl_due: null,
} as const

function renderWithProviders(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedViewsProvider userKey="test-user">
        <DashboardWidgetsProvider userKey="test-user">{ui}</DashboardWidgetsProvider>
      </SavedViewsProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
})

describe('lazy namespace first paint (AUT-945)', () => {
  beforeEach(() => {
    stripLazyNamespacesForTest()
    vi.mocked(customersApi.useUpdateCustomerPaymentTerms).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(customersApi.useCustomers).mockReturnValue({
      data: { data: [] },
      isLoading: false,
    } as never)
  })

  afterEach(async () => {
    await changeUiLanguage('de')
    await ensureNamespaceLoaded('inventory')
    await ensureNamespaceLoaded('reports')
    await ensureNamespaceLoaded('settings')
    await ensureNamespaceLoaded('vehicleStock')
    await ensureNamespaceLoaded('finance')
    await ensureNamespaceLoaded('customers')
    await ensureNamespaceLoaded('workshop')
  })

  it('keeps the dashboard on common copy when the vehicles bundle fails', async () => {
    stripLazyNamespacesForTest()
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeRole: 'ADMIN' } } as never)
    const ensureActual = initI18n.ensureNamespaceLoaded.bind(initI18n)
    for (const language of ['de', 'en'] as const) {
      i18n.removeResourceBundle(language, 'vehicles')
    }
    const rejectSpy = vi.spyOn(initI18n, 'ensureNamespaceLoaded').mockImplementation((namespace) =>
      namespace === 'vehicles' ? Promise.reject(new Error('chunk failed')) : ensureActual(namespace),
    )

    try {
      renderWithProviders(
        <MemoryRouter>
          <DashboardPage />
        </MemoryRouter>,
      )
      expect(await screen.findByText(deCommon.dashboard.title)).toBeInTheDocument()
      expect(screen.queryByText(deCommon.localeBundle.loadFailed)).not.toBeInTheDocument()
    } finally {
      rejectSpy.mockRestore()
    }
  })

  it('hard-reloads tyre storage with German copy, not raw inventory keys', async () => {
    vi.mocked(useTyreSetListState).mockReturnValue({ rows: [], tableProps: { pageCount: 1, isLoading: false } } as never)
    vi.mocked(useDueTyreSets).mockReturnValue({ data: { data: [] }, isLoading: false } as never)
    vi.mocked(useLocations).mockReturnValue({ data: [] } as never)

    renderWithProviders(
      <MemoryRouter initialEntries={['/workshop/tyre-storage']}>
        <Routes>
          <Route element={<LazyNamespaceLayout namespaces={['inventory']} />}>
            <Route path="/workshop/tyre-storage" element={<TyreStorageListPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    expect(document.body.textContent).not.toMatch(/tyreStorage\./)
    expect(await screen.findByText(deInventory.tyreStorage.list.title)).toBeInTheDocument()
  })

  it('first-visits KPI reports with German copy and a pre-selected site name', async () => {
    vi.mocked(useMySites).mockReturnValue({ data: [{ id: 'site-1', name: 'Wien' }] } as never)
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeSiteId: 'site-1', activeRole: 'ADMIN' } } as never)
    vi.mocked(useWorkshopKpiReport).mockReturnValue({ isLoading: false, isError: false, data: undefined } as never)

    renderWithProviders(
      <MemoryRouter>
        <Routes>
          <Route element={<LazyNamespaceLayout namespaces={['reports']} />}>
            <Route path="/" element={<WorkshopKpiReportsPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    expect(document.body.textContent).not.toMatch(/workshopKpi\./)
    expect(await screen.findByText(deReports.workshopKpi.pageTitle)).toBeInTheDocument()
    expect(screen.getByText('Wien')).toBeInTheDocument()
  })

  it('first-visits notification settings with German copy, not raw settings keys', async () => {
    vi.mocked(useAuthSession).mockReturnValue({
      data: { activeRole: 'ADMIN', user: { email: 'admin@example.com' } },
      isLoading: false,
    } as never)

    renderWithProviders(
      <MemoryRouter initialEntries={['/settings?tab=notifications']}>
        <Routes>
          <Route element={<LazyNamespaceLayout namespaces={['settings']} />}>
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/settings/:section" element={<SettingsPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    expect(document.body.textContent).not.toMatch(/\bpage\.title\b/)
    expect(await screen.findByText(deSettings.page.title)).toBeInTheDocument()
    expect(screen.getAllByText(deSettings.tabs.notifications).length).toBeGreaterThan(0)
  })

  it('first-visits vehicle stock and purchase bills in English with translated titles', async () => {
    await changeUiLanguage('en')
    stripLazyNamespacesForTest()

    vi.mocked(useVehicleStockListState).mockReturnValue({
      rows: [],
      tableProps: { pageCount: 1 },
    } as never)
    vi.mocked(usePurchaseInvoiceListState).mockReturnValue({
      bills: [],
      tableProps: { pageCount: 1, isLoading: false },
    } as never)
    vi.mocked(purchaseApi.useDeletePurchaseInvoice).mockReturnValue({ mutateAsync: vi.fn() } as never)

    const { unmount: unmountStock } = renderWithProviders(
      <MemoryRouter>
        <Routes>
          <Route element={<LazyNamespaceLayout namespaces={['vehicleStock']} />}>
            <Route path="/" element={<VehicleStockList />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    expect(document.body.textContent).not.toMatch(/stockList\./)
    expect(await screen.findByText('Vehicle Stock')).toBeInTheDocument()
    unmountStock()
    cleanup()
    stripLazyNamespacesForTest()

    renderWithProviders(
      <MemoryRouter>
        <Routes>
          <Route element={<LazyNamespaceLayout namespaces={['finance']} />}>
            <Route path="/" element={<PurchaseBillsPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    expect(document.body.textContent).not.toMatch(/purchaseBills\./)
    expect(await screen.findByText('Purchase bills')).toBeInTheDocument()
  })

  it('shows German customer search placeholder after the customers bundle loads', async () => {
    vi.mocked(customersApi.useCustomers).mockReturnValue({
      data: { data: [] },
      isLoading: false,
    } as never)

    renderWithProviders(<CustomerSearch value={null} onChange={vi.fn()} />)

    expect(document.body.textContent).not.toMatch(/search\.selectPlaceholder/)
    expect(await screen.findByText(deCustomers.search.selectPlaceholder)).toBeInTheDocument()
  })

  it('tyre set detail shows German workshop copy after the workshop bundle loads', async () => {
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeRole: 'ADMIN' } } as never)
    vi.mocked(useTyreSet).mockReturnValue({
      data: {
        id: 'set-1',
        customerId: 'customer-1',
        vehicleId: 'vehicle-1',
        siteId: 'site-1',
        locationId: 'rack-1',
        label: 'Winter',
        season: 'WINTER',
        tyreCount: 4,
        rimType: 'NONE',
        status: 'IN_STORAGE',
        dotCodes: [],
        events: [],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    } as never)

    renderWithProviders(
      <MemoryRouter initialEntries={['/workshop/tyre-storage/set-1']}>
        <Routes>
          <Route path="/workshop/tyre-storage/:id" element={<TyreSetDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(document.body.textContent).not.toMatch(/tyreReport\./)
    expect(await screen.findByText(deInventory.tyreStorage.detail.recorded.source)).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: deWorkshop.tyreReport.record })).toBeInTheDocument()
  })

  it('tyre set inspection dialog shows German title after the workshop bundle loads', async () => {
    vi.mocked(useAuthSession).mockReturnValue({ data: { activeRole: 'ADMIN' } } as never)
    vi.mocked(useTyreSet).mockReturnValue({
      data: {
        id: 'set-1',
        customerId: 'customer-1',
        vehicleId: 'vehicle-1',
        siteId: 'site-1',
        locationId: 'rack-1',
        label: 'Winter',
        season: 'WINTER',
        tyreCount: 4,
        rimType: 'NONE',
        status: 'IN_STORAGE',
        dotCodes: [],
        events: [],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    } as never)

    renderWithProviders(
      <MemoryRouter initialEntries={['/workshop/tyre-storage/set-1?action=recordTyreMeasurement']}>
        <Routes>
          <Route path="/workshop/tyre-storage/:id" element={<TyreSetDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(document.body.textContent).not.toMatch(/tyreReport\./)
    expect(await screen.findByRole('heading', { name: deWorkshop.tyreReport.record })).toBeInTheDocument()
  })

  it('rejected workshop bundle shows retry instead of the inspection dialog', async () => {
    stripLazyNamespacesForTest()
    const ensureActual = initI18n.ensureNamespaceLoaded.bind(initI18n)
    await ensureActual('inventory')
    for (const language of ['de', 'en'] as const) {
      i18n.removeResourceBundle(language, 'workshop')
    }
    const rejectSpy = vi.spyOn(initI18n, 'ensureNamespaceLoaded').mockImplementation((namespace) =>
      namespace === 'workshop' ? Promise.reject(new Error('chunk failed')) : ensureActual(namespace),
    )

    vi.mocked(useAuthSession).mockReturnValue({ data: { activeRole: 'ADMIN' } } as never)
    vi.mocked(useLocations).mockReturnValue({ data: [] } as never)
    vi.mocked(useTyreSet).mockReturnValue({
      data: {
        id: 'set-1',
        customerId: 'customer-1',
        vehicleId: 'vehicle-1',
        siteId: 'site-1',
        locationId: 'rack-1',
        label: 'Winter',
        season: 'WINTER',
        tyreCount: 4,
        rimType: 'NONE',
        status: 'IN_STORAGE',
        dotCodes: [],
        events: [],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    } as never)

    renderWithProviders(
      <MemoryRouter initialEntries={['/workshop/tyre-storage/set-1?action=recordTyreMeasurement']}>
        <Routes>
          <Route path="/workshop/tyre-storage/:id" element={<TyreSetDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    try {
      expect((await screen.findAllByText(deCommon.localeBundle.loadFailed)).length).toBeGreaterThan(0)
      expect(screen.getAllByRole('button', { name: deCommon.localeBundle.retry }).length).toBeGreaterThan(0)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(document.body.textContent).not.toMatch(/tyreReport\./)
    } finally {
      rejectSpy.mockRestore()
    }
  })

  it('move dialog shows the inventory title when the workshop bundle rejects', async () => {
    stripLazyNamespacesForTest()
    const ensureActual = initI18n.ensureNamespaceLoaded.bind(initI18n)
    await ensureActual('inventory')
    for (const language of ['de', 'en'] as const) {
      i18n.removeResourceBundle(language, 'workshop')
    }
    const rejectSpy = vi.spyOn(initI18n, 'ensureNamespaceLoaded').mockImplementation((namespace) =>
      namespace === 'workshop' ? Promise.reject(new Error('chunk failed')) : ensureActual(namespace),
    )

    vi.mocked(useAuthSession).mockReturnValue({ data: { activeRole: 'ADMIN' } } as never)
    vi.mocked(useLocations).mockReturnValue({
      data: [{ id: 'rack-2', type: 'customer_storage', code: 'R2' }],
    } as never)
    vi.mocked(useTyreSet).mockReturnValue({
      data: {
        id: 'set-1',
        customerId: 'customer-1',
        vehicleId: 'vehicle-1',
        siteId: 'site-1',
        locationId: 'rack-1',
        label: 'Winter',
        season: 'WINTER',
        tyreCount: 4,
        rimType: 'NONE',
        status: 'IN_STORAGE',
        dotCodes: [],
        events: [],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    } as never)

    renderWithProviders(
      <MemoryRouter initialEntries={['/workshop/tyre-storage/set-1']}>
        <Routes>
          <Route path="/workshop/tyre-storage/:id" element={<TyreSetDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    try {
      fireEvent.click(await screen.findByRole('button', { name: deInventory.actions.move }))
      const dialog = await screen.findByRole('dialog')
      expect(dialog).toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: deInventory.tyreStorage.actionDialog.move }),
      ).toBeInTheDocument()
      expect(dialog).not.toHaveTextContent(deCommon.localeBundle.loadFailed)
    } finally {
      rejectSpy.mockRestore()
    }
  })

  it('embeds tyre summary at call sites only after the inventory bundle loads', async () => {
    const loadingQuery = { data: { data: [] }, isLoading: true } as never
    vi.mocked(useTyreSetsByVehicle).mockReturnValue(loadingQuery)
    vi.mocked(useTyreSetsByCustomer).mockReturnValue(loadingQuery)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as never)

    await ensureNamespaceLoaded('customers')
    renderWithProviders(
      <MemoryRouter>
        <CustomerContactCard customer={EMBED_CUSTOMER as never} />
      </MemoryRouter>,
    )
    expect(document.body.textContent).not.toMatch(/tyreStorage\.summary/)
    await screen.findByText(deInventory.tyreStorage.summary.loading)
    cleanup()
    stripLazyNamespacesForTest()

    await ensureNamespaceLoaded('vehicles')
    vi.mocked(useAuthSession).mockReturnValue({ data: { effectiveCapabilities: null } } as never)
    renderWithProviders(
      <MemoryRouter>
        <VehicleInfoCard vehicle={EMBED_VEHICLE as never} />
      </MemoryRouter>,
    )
    expect(document.body.textContent).not.toMatch(/tyreStorage\.summary/)
    await screen.findByText(deInventory.tyreStorage.summary.loading)
    cleanup()
    stripLazyNamespacesForTest()

    // On the work order the row appears with its sets; while they load there is no row.
    vi.mocked(useTyreSetsByVehicle).mockReturnValue({
      data: { data: [{ id: 'set-1', season: 'WINTER', status: 'IN_STORAGE', customerId: 'cust-1' }] },
      isLoading: false,
    } as never)
    render(
      <MemoryRouter>
        <WorkshopOrderTyreSetsEmbed vehicleId="veh-1" />
      </MemoryRouter>,
    )
    expect(document.body.textContent).not.toMatch(/tyreStorage\.summary/)
    await screen.findByText(deInventory.tyreStorage.summary.title)
    cleanup()
    stripLazyNamespacesForTest()

    vi.mocked(useInvoiceSettlement).mockReturnValue({
      data: { rksvMode: 'OFF', payment: null },
      isLoading: false,
    } as never)

    renderInvoicePayments()
    expect(document.body.textContent).not.toMatch(/settlement\./)
    expect(await screen.findByRole('button', { name: deFinance.settlement.transfer.record })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/settlement\./)
  })

  describe('lazy namespace chunk load failure', () => {
    let loadSpy: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      loadSpy = vi.spyOn(initI18n, 'ensureNamespaceLoaded').mockRejectedValue(new Error('chunk failed'))
    })

    afterEach(() => {
      loadSpy.mockRestore()
    })

    async function expectBundleFailureUi() {
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(deCommon.localeBundle.loadFailed)
      expect(screen.getByRole('button', { name: deCommon.localeBundle.retry })).toBeInTheDocument()
    }

    it('LazyNamespaceLayout surfaces bundle failure and retry', async () => {
      renderWithProviders(
        <MemoryRouter>
          <Routes>
            <Route element={<LazyNamespaceLayout namespaces={['inventory']} />}>
              <Route path="/" element={<span>ready child</span>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      await expectBundleFailureUi()
      expect(screen.queryByText('ready child')).not.toBeInTheDocument()
    })

    it('LazyNamespaceContentGate surfaces bundle failure and retry', async () => {
      render(
        <LazyNamespaceContentGate namespaces={['customers']}>
          <span>gated child</span>
        </LazyNamespaceContentGate>,
      )
      await expectBundleFailureUi()
      expect(screen.queryByText('gated child')).not.toBeInTheDocument()
    })

    it('FinanceLocaleGate surfaces bundle failure and retry', async () => {
      render(
        <FinanceLocaleGate>
          <span>finance child</span>
        </FinanceLocaleGate>,
      )
      await expectBundleFailureUi()
      expect(screen.queryByText('finance child')).not.toBeInTheDocument()
    })

    it('TyreSetDetailPage surfaces inventory bundle failure and retry', async () => {
      vi.mocked(useAuthSession).mockReturnValue({ data: { activeRole: 'ADMIN' } } as never)
      vi.mocked(useTyreSet).mockReturnValue({
        data: undefined,
        isLoading: true,
        isError: false,
        refetch: vi.fn(),
      } as never)

      renderWithProviders(
        <MemoryRouter initialEntries={['/workshop/tyre-storage/set-1']}>
          <Routes>
            <Route path="/workshop/tyre-storage/:id" element={<TyreSetDetailPage />} />
          </Routes>
        </MemoryRouter>,
      )
      await expectBundleFailureUi()
    })
  })
})
