import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import * as vendorsApi from '@/api/vendors'
import * as sitesApi from '@/api/sites'
import * as brandsApi from '@/api/brands'
import VendorDetail from './VendorDetail'

const roleMock = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING' | 'DEMO' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(roleMock.role) }))
const invoicesMock = vi.hoisted(() => ({ data: undefined as unknown }))
const payablesMock = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock('@/api/vendor-payables', () => ({
  useVendorPayables: () => ({ data: payablesMock.data, error: null }),
  useVendorInvoices: () => ({ data: invoicesMock.data, error: null }),
}))
vi.mock('@/api/vendors', () => ({
  useVendor: vi.fn(),
  useUpdateVendor: vi.fn(),
  useDeleteVendor: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useVendorArticles: vi.fn(),
  useVendorBankHistory: vi.fn(),
  useVendorOpenOrders: vi.fn(),
}))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))

vi.mock('@/api/brands', () => ({
  useBrands: vi.fn(),
}))

vi.mock('@/components/ui/tabs', async () => {
  const React = await import('react')
  type TabsContextValue = {
    value: string
    onValueChange: (v: string) => void
  }
  const TabsContext = React.createContext<TabsContextValue>({
    value: 'orders',
    onValueChange: () => {},
  })

  function Tabs({
    defaultValue = 'orders',
    value,
    onValueChange,
    children,
  }: {
    defaultValue?: string
    value?: string
    onValueChange?: (v: string) => void
    children: React.ReactNode
  }) {
    const [current, setCurrent] = React.useState(value || defaultValue)
    const active = value !== undefined ? value : current
    const setTab = onValueChange || setCurrent
    return (
      <TabsContext.Provider value={{ value: active, onValueChange: setTab }}>
        <div>{children}</div>
      </TabsContext.Provider>
    )
  }

  function TabsList({ children }: { children: React.ReactNode }) {
    return <div role="tablist">{children}</div>
  }

  function TabsTrigger({
    value,
    children,
  }: {
    value: string
    children: React.ReactNode
  }) {
    const ctx = React.useContext(TabsContext)
    return (
      <button
        type="button"
        role="tab"
        aria-selected={ctx.value === value}
        onClick={() => ctx.onValueChange(value)}
      >
        {children}
      </button>
    )
  }

  function TabsContent({
    value,
    children,
  }: {
    value: string
    children: React.ReactNode
  }) {
    const ctx = React.useContext(TabsContext)
    if (ctx.value !== value) return null
    return <div role="tabpanel">{children}</div>
  }

  return { Tabs, TabsList, TabsTrigger, TabsContent }
})

const mockVendor = {
  id: 'vendor-1',
  name: 'Stahlgruber GmbH',
  email: 'info@stahlgruber.de',
  account_number: 'ACC-1234',
  supportedBrands: [],
  purchase_invoices: [],
}

const mockArticles = [
  {
    id: 'va-1',
    tenant_id: 'tenant-1',
    vendor_id: 'vendor-1',
    catalog_item_id: 'cat-1',
    vendor_article_no: 'ST-98765',
    last_cost: 45.5,
    last_rrp: 89.9,
    catalog_item: {
      id: 'cat-1',
      sku: '0204114532',
      name: 'Bremsbelagsatz',
    },
  },
]

const vienna = { id: 's-w', name: 'Wien' }
const graz = { id: 's-g', name: 'Graz' }

function order(id: string, status: string, site: { id: string; name: string }) {
  return {
    id,
    order_number: `PO-${id}`,
    status,
    createdAt: '2026-01-05T10:00:00.000Z',
    site,
    items: [],
  }
}

function mockOpenOrders(orders: unknown[], totalCount: number, pageCount = 1) {
  ;(vendorsApi.useVendorOpenOrders as ReturnType<typeof vi.fn>).mockReturnValue({
    data: { data: orders, meta: { page: 1, pageSize: 20, totalCount, pageCount, hasMore: pageCount > 1 } },
    isLoading: false,
    error: null,
  })
}

function AddressProbe() {
  return <span data-testid="address">{useLocation().search}</span>
}

function renderComponent(url = '/vendors/vendor-1') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <MemoryRouter initialEntries={[url]}>
      <QueryClientProvider client={queryClient}>
        <AddressProbe />
        <Routes>
          <Route path="/vendors/:id" element={<VendorDetail />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('VendorDetail Price List & Articles integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(vendorsApi.useVendor as ReturnType<typeof vi.fn>).mockReturnValue({
      data: mockVendor,
      isLoading: false,
    })
    ;(vendorsApi.useUpdateVendor as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
    ;(brandsApi.useBrands as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [],
      isLoading: false,
    })
    ;(vendorsApi.useVendorArticles as ReturnType<typeof vi.fn>).mockReturnValue({
      data: mockArticles,
      isLoading: false,
    })
    mockOpenOrders([], 0)
    ;(sitesApi.useMySites as ReturnType<typeof vi.fn>).mockReturnValue({ data: [vienna, graz] })
    ;(vendorsApi.useVendorBankHistory as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    })
  })

  afterEach(() => {
    cleanup()
    invoicesMock.data = undefined
    payablesMock.data = undefined
    roleMock.role = 'ADMIN'
  })

  it('AUT-3701: renders its cards without a duplicate React key', () => {
    const consoleError = vi.spyOn(console, 'error')
    renderComponent()

    expect(consoleError.mock.calls.filter(([message]) => String(message).includes('same key'))).toEqual([])
    consoleError.mockRestore()
  })

  it('AUT-1554: offers the purchase order button only with purchase.order.create', () => {
    renderComponent()
    expect(screen.getByRole('link', { name: /Bestellung/ })).toHaveAttribute('href', '/purchase-orders/new?vendorId=vendor-1')
    cleanup()
    for (const role of ['ACCOUNTING', 'DEMO'] as const) {
      roleMock.role = role
      renderComponent()
      expect(document.querySelector('[data-action-id="vendor.newPurchaseOrder"]')).toBeNull()
      cleanup()
    }
  })

  it('AUT-1835: deactivates an active vendor through the status button', () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    ;(vendorsApi.useUpdateVendor as ReturnType<typeof vi.fn>).mockReturnValue({ mutateAsync, isPending: false })
    renderComponent()
    expect(screen.queryByTestId('vendor-inactive-badge')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Deaktivieren' }))
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'vendor-1', data: { isActive: false } })
  })

  it('AUT-1835/AUT-2574: shows an inactive vendor with a badge, reactivates it and disables the new purchase order with its reason', () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    ;(vendorsApi.useUpdateVendor as ReturnType<typeof vi.fn>).mockReturnValue({ mutateAsync, isPending: false })
    ;(vendorsApi.useVendor as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { ...mockVendor, is_active: false },
      isLoading: false,
    })
    renderComponent()
    expect(screen.getByTestId('vendor-inactive-badge')).toBeInTheDocument()
    const newOrder = document.querySelector('[data-action-id="vendor.newPurchaseOrder"]')
    expect(newOrder).toBeDisabled()
    expect(newOrder).toHaveAttribute('aria-describedby', 'vendor-new-order-reason')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Lieferant inaktiv. Zuerst aktivieren.')
    expect(document.querySelector('[data-action-id="vendor.newPurchaseBill"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Aktivieren' }))
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'vendor-1', data: { isActive: true } })
  })

  it('AUT-1844: hides the price list import for roles without access to the admin data import', () => {
    for (const role of ['SALES', 'ACCOUNTING'] as const) {
      roleMock.role = role
      renderComponent()
      expect(document.querySelector('[data-action-id="vendor.importPriceList"]')).toBeNull()
      cleanup()
    }
  })

  it('AUT-1827: DEMO (read only) sees no price-list, bill or inline edit entry', () => {
    roleMock.role = 'DEMO'
    renderComponent()
    expect(screen.getByRole('heading', { name: 'Stahlgruber GmbH' })).toBeInTheDocument()
    expect(document.querySelector('[data-action-id="vendor.importPriceList"]')).toBeNull()
    expect(document.querySelector('[data-action-id="vendor.newPurchaseBill"]')).toBeNull()
    expect(screen.queryByRole('button', { name: /Stahlgruber GmbH/ })).toBeNull()
    // Payment terms are shown but cannot be edited or saved without vendor.update.
    expect(screen.getByLabelText(/Zahlungsziel/)).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull()
    expect(screen.getByTestId('vendor-bank-form').querySelector('button[type="submit"]')).toBeNull()
    expect(screen.getByTestId('vendor-address-form').querySelector('button[type="submit"]')).toBeNull()
  })

  it('AUT-1827: ADMIN keeps the price-list, bill and inline edit entries', () => {
    renderComponent()
    expect(document.querySelector('[data-action-id="vendor.importPriceList"]')).not.toBeNull()
    expect(document.querySelector('[data-action-id="vendor.newPurchaseBill"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: /Stahlgruber GmbH/ })).toBeInTheDocument()
    expect(screen.getByLabelText(/Zahlungsziel/)).not.toHaveAttribute('readonly')
    expect(screen.getAllByRole('button', { name: /Speichern/ }).length).toBeGreaterThan(0)
    expect(screen.getByTestId('vendor-bank-form').querySelector('button[type="submit"]')).not.toBeNull()
    expect(screen.getByTestId('vendor-address-form').querySelector('button[type="submit"]')).not.toBeNull()
  })

  it.each([
    ['invoices', 'Rechnungen'],
    ['articles', 'Artikel'],
  ])('AUT-3728: WHEN opened with ?tab=%s THEN that tab is active', (tab, name) => {
    renderComponent(`/vendors/vendor-1?tab=${tab}`)
    expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
  })

  it('AUT-3728: WHEN a tab is chosen THEN the address keeps it', () => {
    renderComponent()
    fireEvent.click(screen.getByRole('tab', { name: 'Rechnungen' }))
    expect(screen.getByTestId('address')).toHaveTextContent('?tab=invoices')
  })

  it('AUT-2583: WHEN opened with ?tab=brands THEN the Marken tab is active', () => {
    renderComponent('/vendors/vendor-1?tab=brands')
    expect(screen.getByRole('tab', { name: 'Marken' })).toHaveAttribute('aria-selected', 'true')
  })

  it('AUT-1827: a read-only role cannot change the supported brands', () => {
    roleMock.role = 'DEMO'
    const mutateAsync = vi.fn()
    ;(vendorsApi.useUpdateVendor as ReturnType<typeof vi.fn>).mockReturnValue({ mutateAsync, isPending: false })
    ;(brandsApi.useBrands as ReturnType<typeof vi.fn>).mockReturnValue({ data: [{ id: 7, name: 'Bosch' }], isLoading: false })
    renderComponent()
    fireEvent.click(screen.getByRole('tab', { name: 'Marken' }))
    const combobox = screen.getByRole('combobox', { name: /Marken/i })
    expect(combobox).toHaveClass('pointer-events-none')
    fireEvent.click(combobox)
    fireEvent.click(screen.getByText('Bosch'))
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('renders "+ Preisliste importieren" action button with preselected vendorId link', () => {
    renderComponent()

    const importBtn = screen.getByRole('link', { name: /\+ Preisliste importieren/i })
    expect(importBtn).toBeInTheDocument()
    expect(importBtn).toHaveAttribute(
      'href',
      '/settings/data-import?entity=SUPPLIER_PRICE_LIST&vendorId=vendor-1',
    )
  })

  it('renders "Artikel" tab with mapped articles', () => {
    renderComponent()

    const tabTrigger = screen.getByRole('tab', { name: /Artikel/i })
    expect(tabTrigger).toBeInTheDocument()

    fireEvent.click(tabTrigger)

    expect(screen.getByText('ST-98765')).toBeInTheDocument()
    expect(screen.getByText('Bremsbelagsatz')).toBeInTheDocument()
    expect(screen.getByText('(0204114532)')).toBeInTheDocument()
  })

  // Regression: the loading state was a bare text block instead of a skeleton.
  it('WHEN the vendor is loading THEN a Skeleton is shown instead of the loading text', async () => {
    ;(vendorsApi.useVendor as ReturnType<typeof vi.fn>).mockReturnValue({ data: undefined, isLoading: true })
    const { container } = renderComponent()

    expect(await screen.findByRole('status')).toHaveTextContent('Lieferantendetails werden geladen')
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
  })

  // Regression: the missing vendor was a bare text block, not the shared Empty.
  it('WHEN the vendor does not exist THEN the shared Empty is shown with the German text', () => {
    ;(vendorsApi.useVendor as ReturnType<typeof vi.fn>).mockReturnValue({ data: undefined, isLoading: false })
    const { container } = renderComponent()

    expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent('Lieferant nicht gefunden (evtl. gelöscht).')
    expect(screen.getByRole('link', { name: 'Zur Lieferantenliste' })).toHaveAttribute('href', '/vendors')
  })

  describe('AUT-1842 open orders tab', () => {
    it('WHEN open orders exist in two sites THEN both are listed with a site column, a total and a site filter', () => {
      mockOpenOrders([order('1', 'SENT', vienna), order('2', 'DRAFT', graz)], 2)
      renderComponent()

      expect(screen.getByRole('columnheader', { name: 'Standort' })).toBeInTheDocument()
      expect(screen.getByText('PO-1')).toBeInTheDocument()
      expect(screen.getByText('PO-2')).toBeInTheDocument()
      expect(screen.queryByText(/offene Bestellung/)).toBeNull()
      expect(screen.getByRole('combobox', { name: 'Nach Standort filtern' })).toHaveTextContent('Alle Standorte')
    })

    it('WHEN there are more orders than one page THEN the next page is requested', () => {
      mockOpenOrders([order('1', 'SENT', vienna)], 45, 3)
      renderComponent()

      expect(screen.queryByText(/offene Bestellung/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
      expect(vendorsApi.useVendorOpenOrders).toHaveBeenLastCalledWith('vendor-1', 2, null, 'open')
    })

    it('WHEN the vendor has no open orders THEN the empty state is shown without a pager', () => {
      renderComponent()

      expect(screen.getByText('Keine offenen Bestellungen')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Weiter' })).toBeNull()
    })

    it('AUT-2644: WHEN Alle is chosen THEN all orders are requested from page 1 and the empty text changes', () => {
      renderComponent()

      expect(screen.getByText('Keine offenen Bestellungen')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('radio', { name: 'Alle' }))
      expect(vendorsApi.useVendorOpenOrders).toHaveBeenLastCalledWith('vendor-1', 1, null, 'all')
      expect(screen.getByText('Keine Bestellungen')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('radio', { name: 'Offen' }))
      expect(vendorsApi.useVendorOpenOrders).toHaveBeenLastCalledWith('vendor-1', 1, null, 'open')
    })

    it('WHEN loading the orders fails THEN an error row is shown', () => {
      ;(vendorsApi.useVendorOpenOrders as ReturnType<typeof vi.fn>).mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error('boom'),
      })
      renderComponent()

      expect(screen.getByText('Bestellungen konnten nicht geladen werden')).toBeInTheDocument()
    })
  })

  it('AUT-1840: WHEN the history tabs are shown THEN bills and orders are real links', () => {
    mockOpenOrders([order('po-1', 'SENT', vienna)], 1)
    ;(vendorsApi.useVendor as ReturnType<typeof vi.fn>).mockReturnValue({
      data: {
        ...mockVendor,
      },
      isLoading: false,
    })
    invoicesMock.data = {
      data: [
        {
          id: 'bill-1', invoice_number: null, vendor_invoice_number: 'UIA-ER-02', status: 'POSTED',
          invoice_date: '2026-01-03', due_date: '2026-01-17', total_amount: '10', open_amount: '10', is_overdue: false,
        },
      ],
      meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
    }
    renderComponent()
    expect(screen.getByRole('link', { name: 'Bestellung PO-po-1 öffnen' })).toHaveAttribute('href', '/purchase-orders/po-1')
    const tabs = screen.getAllByRole('tab')
    fireEvent.click(tabs.find((tab) => /Rechnung/i.test(tab.textContent ?? ''))!)
    const billLink = screen.getByRole('link', { name: 'Eingangsrechnung UIA-ER-02 öffnen' })
    expect(billLink).toHaveAttribute('href', '/purchase-bills/bill-1')
    expect(billLink).not.toHaveAttribute('tabindex', '-1')
    expect(billLink.className).toContain('after:inset-0')
    expect(billLink.closest('tr')).toHaveClass('relative')
  })

  it('AUT-1846: header shows account number and brands, no open counts (AUT-2437), no UUID fragment', () => {
    ;(vendorsApi.useVendor as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { ...mockVendor, id: 'c2447829-aaaa-bbbb-cccc-111122223333', supportedBrands: [{ id: 1, name: 'Bosch' }] },
      isLoading: false,
    })
    mockOpenOrders([], 1)
    payablesMock.data = { open_count: 1, open_amount: '10', overdue_count: 0, overdue_amount: '0' }
    renderComponent()
    const summary = screen.getByTestId('vendor-header-summary')
    expect(summary).toHaveTextContent('Kreditorennr. ACC-1234 · Bosch')
    expect(summary).not.toHaveTextContent(/offene (Bestellung|Rechnung)/)
    expect(screen.queryByText(/c2447829/)).toBeNull()
  })

  it('AUT-4351: header says that no brands are assigned', () => {
    renderComponent()
    expect(screen.getByTestId('vendor-header-summary').textContent).toBe('Kreditorennr. ACC-1234 · Keine Marken zugeordnet (alle bestellbar)')
  })

  it('AUT-4351: header shows the no-brands hint also without an account number', () => {
    ;(vendorsApi.useVendor as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { ...mockVendor, account_number: null },
      isLoading: false,
    })
    renderComponent()
    expect(screen.getByTestId('vendor-header-summary').textContent).toBe('Keine Marken zugeordnet (alle bestellbar)')
  })
})
