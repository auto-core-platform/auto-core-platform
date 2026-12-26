import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { toAccess } from '@/access/access'
import CustomerDetail from './CustomerDetail'
import { toast } from 'sonner'
import { fetchWithAuth } from '@/api/client'
import * as customersApi from '@/api/customers'
import { formatDate } from '@/lib/format'
import { formatStatusLabel } from '@/lib/i18n'
import {
  resetIntentPrefetchScheduler,
  scheduleDetailPrefetch,
  scheduleIntentPrefetch,
} from '@/lib/intent-prefetch'
import { formatCurrency as formatCurrencyRaw } from '@/lib/utils'
import { deCustomers } from '@/test/de-customers'
import deCommon from '../../../../../locales/de/common.json'

const editLabel = (field: string) => deCommon.contactValue.editContact.replace('{{field}}', field)
import { PageBreadcrumbsProvider, PageContainerWithBreadcrumbs } from '@/components/layout/PageBreadcrumbs'

const mockNavigate = vi.fn()

vi.mock('@/components/tasks/RecordTasksCard', () => ({ RecordTasksCard: () => null }))
vi.mock('@/components/online-booking/OpenBookingRequestsHint', () => ({ OpenBookingRequestsHint: () => null }))
vi.mock('@/api/client', () => ({
  fetchWithAuth: vi.fn(),
}))
// The legacy open items badge has its own spec; here it must not add a request.
vi.mock('@/components/customers/LegacyOpenItemsBadge', () => ({ LegacyOpenItemsBadge: () => null }))
vi.mock('@/api/useLegacyOpenItems', () => ({
  useLegacyOpenItemCustomerSummary: () => ({ data: undefined }),
  useLegacyOpenItemOverdueFlag: () => ({ data: undefined }),
}))
vi.mock('@/components/customers/ReceivablesBadge', () => ({ ReceivablesBadge: () => null }))
vi.mock('@/components/finance/CustomerCreditNotice', () => ({ CustomerReceivablesCredit: () => null }))
// The open amounts have their own spec (CustomerInvoicesTab.test.tsx).
vi.mock('./useCustomerOpenInvoices', () => ({
  useCustomerOpenInvoices: () => ({ state: 'hidden', items: [], totals: null, retry: () => {} }),
}))
vi.mock('@/api/customers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/customers')>()
  return {
    ...actual,
    useCustomer: vi.fn(),
    useUpdateCustomer: vi.fn(),
    useCustomerActivity: vi.fn(() => ({
      data: {
        pages: [{ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }],
        pageParams: [undefined],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    })),
    useCustomerNotes: vi.fn(() => ({
      data: { data: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    })),
  }
})
let mockRole: Parameters<typeof accessForRole>[0] = 'ADMIN'
let mockPermissions: string[] | null = null
vi.mock('@/access/use-access', () => ({
  useAccess: () =>
    mockPermissions
      ? toAccess({ permissions: mockPermissions, uiProfile: 'STANDARD', permissionsVersion: 'test-custom' })
      : accessForRole(mockRole),
}))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))
vi.mock('@/components/status/StatusBadge', () => ({
  StatusBadge: ({ status }: { status: string }) => <span data-testid='status'>{status}</span>,
}))
vi.mock('@/features/tyre-storage/TyreSetsSummary', () => ({
  TyreSetsSummary: ({ customerId }: { customerId: string }) => <div data-testid='tyre-sets'>{customerId}</div>,
}))
vi.mock('./CustomerConsentPanel', () => ({
  CustomerConsentPanel: (props: { customerId: string; contactEmail: string | null; contactPhone: string | null }) => (
    <div data-testid='consent-panel'>{JSON.stringify(props)}</div>
  ),
}))
vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({
  WorkshopOrderIntakeDialog: (props: { initialVehicleId?: string; onOpenChange: (open: boolean) => void }) => (
    <div data-testid='start-service'>
      <span data-testid='start-service-props'>{JSON.stringify({ vehicleId: props.initialVehicleId })}</span>
      <button type='button' onClick={() => props.onOpenChange(true)}>keep-open</button>
      <button type='button' onClick={() => props.onOpenChange(false)}>close-service</button>
    </div>
  ),
}))

vi.mock('@/components/vehicles/VehicleDialog', () => ({
  VehicleDialog: (props: {
    open?: boolean
    defaultCustomer?: { id: string }
    onOpenChange?: (open: boolean) => void
    onSaved?: (vehicle: { id: string; year: number; make: string; model: string; plate: string | null }) => void
  }) =>
    props.open ? (
      <div data-testid='vehicle-dialog'>
        <span data-testid='vehicle-dialog-customer-id'>{props.defaultCustomer?.id}</span>
        <button
          type='button'
          onClick={() => {
            props.onSaved?.({ id: 'veh-new', year: 2021, make: 'Skoda', model: 'Fabia', plate: null })
            props.onOpenChange?.(false)
          }}
        >
          save-vehicle
        </button>
      </div>
    ) : null,
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const mockCustomer = {
  id: 'cust-100',
  type: 'PRIVATE' as const,
  first_name: 'John',
  last_name: 'Doe',
  company_name: null,
  email: 'john.doe@example.com',
  phone: '+43 123 456789',
  address_street: 'Musterstrasse 1',
  address_zip: '1010',
  address_city: 'Vienna',
  address_country: 'Austria',
  notes: 'VIP customer',
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-02T10:00:00.000Z',
  sales_orders: [
    {
      id: 'so-1',
      order_number: 'SO-2026-0001',
      status: 'CONFIRMED' as const,
      total_amount: 250,
      createdAt: '2026-02-01T10:00:00.000Z',
    },
  ],
  workshop_orders: [
    {
      id: 'wo-1',
      order_number: 'WO-2026-0001',
      status: 'IN_PROGRESS' as const,
      createdAt: '2026-02-02T10:00:00.000Z',
      tasks: [
        {
          lineItems: [
            { quantity: 2, unitPrice: 50 },
          ],
        },
      ],
    },
  ],
  invoices: [],
  vehicles: [
    {
      id: 'veh-1',
      vin: 'WAUZZZ8V1KA123456',
      license_plate: 'W-1234AB',
      make: 'Audi',
      model: 'A3',
      year: 2020,
    },
  ],
}

describe('CustomerDetail', () => {
  afterEach(() => {
    cleanup()
    resetIntentPrefetchScheduler()
    vi.useRealTimers()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    resetIntentPrefetchScheduler()
    asMock(customersApi.useUpdateCustomer).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
  })

  it('shows no loading skeleton when opening a customer detail prefetched via the intent scheduler', async () => {
    vi.useFakeTimers()
    const actualCustomersApi = await vi.importActual<typeof import('@/api/customers')>(
      '@/api/customers',
    )
    asMock(customersApi.useCustomer).mockImplementation(actualCustomersApi.useCustomer)
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      json: async () => mockCustomer,
    } as Response)

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    scheduleIntentPrefetch('row-hover:cust-100', () => {
      scheduleDetailPrefetch(
        queryClient,
        actualCustomersApi.customerDetailQueryOptions('cust-100'),
      )
    })
    await vi.advanceTimersByTimeAsync(100)

    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/customers/cust-100')
    const customerCalls = () => vi.mocked(fetchWithAuth).mock.calls.filter(([url]) => url === '/api/customers/cust-100')

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/customers/cust-100']}>
          <Routes>
            <Route path="/customers/:id" element={<CustomerDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByText(deCustomers.detail.loading)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'John Doe' })).toBeInTheDocument()
    expect(customerCalls()).toHaveLength(1)
  })

  it('renders loading state when fetching customer', async () => {
    asMock(customersApi.useCustomer).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/customers/cust-100']}>
          <Routes>
            <Route path="/customers/:id" element={<CustomerDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // The skeleton appears after a short delay so fast responses do not flash it.
    expect(await screen.findByText(deCustomers.detail.loading)).toBeInTheDocument()
  })

  it('renders error state when fetch fails', () => {
    asMock(customersApi.useCustomer).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('Network timeout'),
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/customers/cust-100']}>
          <Routes>
            <Route path="/customers/:id" element={<CustomerDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(
      screen.getByText(
        deCustomers.detail.loadFailed.replace('{{message}}', 'Ein unerwarteter Fehler ist aufgetreten.'),
      ),
    ).toBeInTheDocument()
  })

  it('renders not found when customer data is null', () => {
    asMock(customersApi.useCustomer).mockReturnValue({
      data: null,
      isLoading: false,
      error: null,
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/customers/cust-100']}>
          <Routes>
            <Route path="/customers/:id" element={<CustomerDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText(deCustomers.detail.notFound)).toBeInTheDocument()
  })

  it.each(['legacy_system:company_a', 'legacy_system:company_b'])('shows a single legacy customer number with its source %s as read-only text', (source_system) => {
    renderDetail(baseCustomer({ legacy_ids: [{ source_system, external_id: '00123' }] }))

    expect(screen.getByText(`Alte Kundennr. (Vorsystem) — ${source_system}`)).toBeInTheDocument()
    const number = screen.getByText('00123')
    fireEvent.click(number)
    expect(screen.queryByRole('textbox', { name: /Alte Kundennr/ })).not.toBeInTheDocument()
    expect(asMock(customersApi.useUpdateCustomer).mock.results[0].value.mutateAsync).not.toHaveBeenCalled()
  })

  it('shows separate legacy customer numbers for each source company', () => {
    renderDetail(baseCustomer({ legacy_ids: [
      { source_system: 'legacy_system:company_a', external_id: '00123' },
      { source_system: 'legacy_system:company_b', external_id: '00123' },
    ] }))

    expect(screen.getByText('Alte Kundennr. (Vorsystem) — legacy_system:company_a')).toBeInTheDocument()
    expect(screen.getByText('Alte Kundennr. (Vorsystem) — legacy_system:company_b')).toBeInTheDocument()
    expect(screen.getAllByText('00123')).toHaveLength(2)
  })

  it.each([undefined, []])('hides legacy customer metadata when no numbers exist (%s)', (legacy_ids) => {
    renderDetail(baseCustomer({ legacy_ids }))
    expect(screen.queryByText(/Alte Kundennr/)).not.toBeInTheDocument()
  })

  it('renders customer details, active orders, and vehicles tab', () => {
    asMock(customersApi.useCustomer).mockReturnValue({
      data: mockCustomer,
      isLoading: false,
      error: null,
    })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/customers/cust-100']}>
          <Routes>
            <Route path="/customers/:id" element={<CustomerDetail />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText('John Doe')).toBeInTheDocument()
    expect(screen.getByText('john.doe@example.com')).toBeInTheDocument()
    expect(screen.getByText('+43 123 456789')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByRole('tab', { name: deCustomers.detail.tabs.activeOrders }), { button: 0 })
    expect(screen.getByText(/SO-2026-0001/i)).toBeInTheDocument()
    expect(screen.getByText(/WO-2026-0001/i)).toBeInTheDocument()
  })
})

// --- Characterization tests (AUT-672): pin today's behavior before the refactor ---

const detail = deCustomers.detail
const formatCurrency = (value: number) => formatCurrencyRaw(value).replace(/\s+/g, ' ')
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{{${key}}}`, value), template)

type TestCustomer = Omit<typeof mockCustomer, 'type' | 'company_name' | 'email' | 'phone' | 'sales_orders' | 'workshop_orders' | 'vehicles' | 'invoices'> & {
  type: 'PRIVATE' | 'COMPANY'
  company_name: string | null
  email: string | null
  phone: string | null
  vat_id?: string | null
  payment_terms_days?: number | null
  legacy_ids?: Array<{ source_system: string; external_id: string }>
  sales_orders: unknown[]
  workshop_orders: unknown[]
  invoices: unknown[]
  invoices_meta?: unknown
  vehicles: unknown[]
  vehicle_parties: unknown[]
}

const baseCustomer = (overrides: Partial<TestCustomer> = {}): TestCustomer => ({
  ...mockCustomer,
  id: '12345678-aaaa-bbbb',
  phone: '+43 660 1234567',
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  vehicles: [],
  vehicle_parties: [],
  ...overrides,
})

function renderDetail(customer: TestCustomer | null, search = '') {
  asMock(customersApi.useCustomer).mockReturnValue({ data: customer, isLoading: false, error: null })
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/customers/12345678-aaaa-bbbb${search}`]}>
        <PageBreadcrumbsProvider>
          <PageContainerWithBreadcrumbs>
            <Routes>
              <Route path='/customers/:id' element={<CustomerDetail />} />
            </Routes>
          </PageContainerWithBreadcrumbs>
        </PageBreadcrumbsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })

const audi = { id: 'veh-1', vin: 'WAUZZZ8V1KA123456', plate: 'W-1234AB', make: 'Audi', model: 'A3', year: 2020 }
const bmwNoPlate = { id: 'veh-2', vin: null, plate: null, make: 'BMW', model: '320d', year: 2018 }
const audiOwner = {
  id: 'cvp-1',
  vehicle_id: 'veh-1',
  role: 'OWNER',
  valid_from: '2024-03-01',
  valid_to: null,
  source: 'MANUAL',
  is_active: true,
  vehicle: { id: 'veh-1', make: 'Audi', model: 'A3', plate: 'W-1234AB' },
}
const bmwPreviousOwner = {
  id: 'cvp-2',
  vehicle_id: 'veh-2',
  role: 'PREVIOUS_OWNER',
  valid_from: '2019-01-01',
  valid_to: '2023-12-31',
  source: 'LEGACY_IMPORT',
  is_active: false,
  vehicle: { id: 'veh-2', make: 'BMW', model: '320d', plate: null },
}

describe('CustomerDetail characterization', () => {
  const mutateAsync = vi.fn()

  afterEach(() => {
    mockRole = 'ADMIN'
    mockPermissions = null
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue(undefined)
    asMock(customersApi.useUpdateCustomer).mockReturnValue({ mutateAsync, isPending: false })
  })

  describe('header', () => {
    it('shows a private customer by full name without company badge, with phone instead of an id fragment and back link', () => {
      renderDetail(baseCustomer())

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('John Doe')
      expect(screen.queryByText(detail.companyBadge)).not.toBeInTheDocument()
      expect(screen.getByText(fill(detail.phoneLabel, { phone: '+43 660 1234567' }))).toBeInTheDocument()
      expect(screen.queryByText(/^ID: /)).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: detail.backAria })).toHaveAttribute('href', '/customers')
      expect(screen.getByTestId('tyre-sets')).toHaveTextContent('12345678-aaaa-bbbb')
    })

    it('omits the header phone when the customer has none', () => {
      renderDetail(baseCustomer({ phone: null }))

      expect(screen.queryByText(/Tel\./)).not.toBeInTheDocument()
      expect(screen.queryByText(/^ID: /)).not.toBeInTheDocument()
    })

    it('shows a company customer by company name with the company badge and contact person fields', () => {
      renderDetail(baseCustomer({ type: 'COMPANY', company_name: 'Muster GmbH' }))

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Muster GmbH')
      expect(screen.getByText(detail.companyBadge)).toBeInTheDocument()
      expect(screen.getByText(detail.fields.companyName)).toBeInTheDocument()
      expect(screen.getByText(detail.fields.contactFirstName)).toBeInTheDocument()
      expect(screen.getByText(detail.fields.contactLastName)).toBeInTheDocument()
      expect(screen.queryByText(detail.fields.firstName)).not.toBeInTheDocument()
    })

    it('shows private name fields for a private customer', () => {
      renderDetail(baseCustomer())

      expect(screen.getByText(detail.fields.firstName)).toBeInTheDocument()
      expect(screen.getByText(detail.fields.lastName)).toBeInTheDocument()
      expect(screen.queryByText(detail.fields.companyName)).not.toBeInTheDocument()
    })

    it('uses the breadcrumb fallback label when a company has no company name and no person name', () => {
      renderDetail(baseCustomer({ type: 'COMPANY', company_name: null, first_name: '', last_name: '' }))

      const trail = screen.getByRole('navigation', { name: 'Breadcrumb' })
      expect(within(trail).getByText(detail.breadcrumbFallback)).toHaveAttribute('aria-current', 'page')
    })

    it('links the new sales order action to the customer', () => {
      renderDetail(baseCustomer())

      expect(screen.getByRole('link', { name: detail.newSalesOrder })).toHaveAttribute(
        'href',
        '/sales-orders/new?customerId=12345678-aaaa-bbbb',
      )
    })
  })

  describe('header action variants (AUT-2482)', () => {
    it('makes Werkstattauftrag primary and Kundenauftrag and Neuer Kostenvoranschlag secondary', () => {
      renderDetail(baseCustomer())

      const primary = screen.getByRole('button', { name: detail.startService })
      expect(primary).toHaveClass('bg-primary')
      expect(primary).not.toHaveClass('bg-secondary')
      const salesOrder = screen.getByRole('link', { name: detail.newSalesOrder })
      expect(salesOrder).toHaveClass('bg-secondary')
      expect(salesOrder).not.toHaveClass('bg-primary')
      const estimate = screen.getByRole('button', { name: detail.newEstimate })
      expect(estimate).toHaveClass('bg-secondary')
    })
  })

  describe('header actions per role (AUT-2482, AUT-2826)', () => {
    it.each([
      ['OWNER', true, true, true],
      ['ADMIN', true, true, true],
      ['SALES', true, true, true],
      ['TECH', false, false, false],
      ['ACCOUNTING', false, false, false],
      ['DEMO', true, false, false],
    ] as const)('%s: Werkstattauftrag %s, Kundenauftrag %s, Neuer Kostenvoranschlag %s', (role, hasService, hasSalesOrder, hasEstimate) => {
      mockRole = role
      renderDetail(baseCustomer())

      expect(screen.queryByRole('button', { name: detail.startService }) !== null).toBe(hasService)
      expect(screen.queryByRole('link', { name: detail.newSalesOrder }) !== null).toBe(hasSalesOrder)
      expect(screen.queryByRole('button', { name: detail.newEstimate }) !== null).toBe(hasEstimate)
    })
  })

  describe('read-only file without customer.update (AUT-2826)', () => {
    it('shows ACCOUNTING the fields as text, without add prompts or the consent tab; payment terms stay editable (AUT-2827)', () => {
      mockRole = 'ACCOUNTING'
      renderDetail(baseCustomer({ email: null, vat_id: null, payment_terms_days: 30 }))

      expect(screen.queryByText(detail.empty.email)).not.toBeInTheDocument()
      expect(screen.queryByText(detail.empty.vatId)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: detail.addressBlock.editBlock })).not.toBeInTheDocument()
      expect(screen.getByLabelText(deCustomers.dialog.paymentTerms.days)).toHaveValue(30)
      expect(screen.getByRole('button', { name: deCustomers.dialog.paymentTerms.save })).toBeInTheDocument()
      expect(screen.queryByText('John')?.closest('button') ?? null).toBeNull()
      expect(screen.queryByRole('tab', { name: deCustomers.consent.tab })).not.toBeInTheDocument()
    })

    it('falls back to the activity tab and mounts no consent panel on ?tab=consent', () => {
      mockRole = 'ACCOUNTING'
      renderDetail(baseCustomer(), '?tab=consent')

      expect(screen.queryByTestId('consent-panel')).not.toBeInTheDocument()
      expect(screen.getByRole('tab', { name: detail.tabs.activity })).toHaveAttribute('aria-selected', 'true')
    })

    it.each(['ADMIN', 'SALES'] as const)('keeps the editors and the consent tab for %s', (role) => {
      mockRole = role
      renderDetail(baseCustomer())

      expect(screen.queryByRole('button', { name: deCustomers.dialog.paymentTerms.save }) !== null).toBe(role === 'ADMIN')
      expect(screen.getByRole('button', { name: detail.addressBlock.editBlock })).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: deCustomers.consent.tab })).toBeInTheDocument()
    })
  })

  describe('contact card inline edit', () => {
    it('shows the empty text for missing contact values', () => {
      renderDetail(baseCustomer({ email: null, phone: null, vat_id: null }))

      expect(screen.getByText(detail.empty.email)).toBeInTheDocument()
      expect(screen.getByText(detail.empty.phone)).toBeInTheDocument()
      expect(screen.getByText(detail.empty.vatId)).toBeInTheDocument()
    })

    it.each([
      ['first_name', 'John', detail.aria.firstName],
      ['last_name', 'Doe', detail.aria.lastName],
      ['email', 'john.doe@example.com', detail.aria.email],
      ['phone', '+43 123 456789', detail.aria.phone],
      ['address_street', 'Musterstrasse 1', detail.aria.street],
      ['address_zip', '1010', detail.aria.zip],
      ['address_city', 'Vienna', detail.aria.city],
      ['address_country', 'Austria', detail.aria.country],
      ['vat_id', 'ATU12345678', detail.aria.vatId],
    ])('saves %s of a private customer with the field name as the patch key', async (field, shown, ariaLabel) => {
      renderDetail(baseCustomer({ vat_id: 'ATU12345678' }))

      fireEvent.click(
        field === 'email' || field === 'phone'
          ? screen.getByRole('button', { name: editLabel(ariaLabel) })
          : screen.getByText(shown),
      )
      fireEvent.change(screen.getByLabelText(ariaLabel), { target: { value: 'next value' } })
      fireEvent.keyDown(screen.getByLabelText(ariaLabel), { key: 'Enter' })

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.updated))
      expect(mutateAsync).toHaveBeenCalledWith({ id: '12345678-aaaa-bbbb', data: { [field]: 'next value' }, seen: expect.any(Object) })
    })

    it.each([
      ['company_name', 'Muster GmbH', detail.aria.companyName],
      ['first_name', 'John', detail.aria.contactFirstName],
      ['last_name', 'Doe', detail.aria.contactLastName],
    ])('saves %s of a company customer', async (field, shown, ariaLabel) => {
      renderDetail(baseCustomer({ type: 'COMPANY', company_name: 'Muster GmbH' }))

      fireEvent.click(screen.getByRole('button', { name: shown }))
      fireEvent.change(screen.getByLabelText(ariaLabel), { target: { value: 'next value' } })
      fireEvent.keyDown(screen.getByLabelText(ariaLabel), { key: 'Enter' })

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.updated))
      expect(mutateAsync).toHaveBeenCalledWith({ id: '12345678-aaaa-bbbb', data: { [field]: 'next value' }, seen: expect.any(Object) })
    })

    it('shows the translated message, never the API text, when the save fails with an Error', async () => {
      mutateAsync.mockRejectedValue(new Error('Email already used'))
      renderDetail(baseCustomer())

      fireEvent.click(screen.getByRole('button', { name: editLabel(detail.aria.email) }))
      fireEvent.change(screen.getByLabelText(detail.aria.email), { target: { value: 'dup@example.com' } })
      fireEvent.keyDown(screen.getByLabelText(detail.aria.email), { key: 'Enter' })

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail.updateFailed))
      expect(toast.error).not.toHaveBeenCalledWith('Email already used')
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('shows the generic message when the save fails with a non-Error value', async () => {
      mutateAsync.mockRejectedValue('boom')
      renderDetail(baseCustomer())

      fireEvent.click(screen.getByRole('button', { name: editLabel(detail.aria.email) }))
      fireEvent.change(screen.getByLabelText(detail.aria.email), { target: { value: 'dup@example.com' } })
      fireEvent.keyDown(screen.getByLabelText(detail.aria.email), { key: 'Enter' })

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail.updateFailed))
    })
  })

  describe('active orders tab', () => {
    const orderCustomer = () =>
      baseCustomer({
        sales_orders: [
          { id: 'so-old', order_number: 'SO-1', status: 'CONFIRMED', total_amount: '100.5', createdAt: '2026-01-01T10:00:00.000Z' },
          { id: 'so-done', order_number: 'SO-DONE', status: 'INVOICED', total_amount: 9, createdAt: '2026-03-01T10:00:00.000Z' },
          { id: 'abcdef123456', order_number: '', status: 'DRAFT', total_amount: 'not-a-number', createdAt: '2026-03-02T10:00:00.000Z' },
        ],
        workshop_orders: [
          {
            id: 'wo-mid',
            order_number: 'WO-1',
            status: 'IN_PROGRESS',
            createdAt: '2026-02-01T10:00:00.000Z',
            tasks: [
              { lineItems: [{ quantity: 2, unitPrice: 50 }, { quantity: 'x', unitPrice: 10 }] },
              { lineItems: [{ quantity: '3', unitPrice: '5.5' }] },
              {},
            ],
          },
          { id: 'wo-done', order_number: 'WO-DONE', status: 'INVOICED', createdAt: '2026-03-05T10:00:00.000Z' },
          { id: 'wo-nonumber', status: 'SCHEDULED', createdAt: '2026-02-15T10:00:00.000Z' },
        ],
      })

    it('lists non-invoiced sales and workshop orders newest first with numbers, labels, status and totals', () => {
      renderDetail(orderCustomer())
      openTab(detail.tabs.activeOrders)

      const rows = within(screen.getByRole('tabpanel')).getAllByRole('button').filter((row) => row.getAttribute('aria-label'))
      expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
        fill(detail.aria.openSalesOrder, { number: '#abcdef12' }),
        fill(detail.aria.openServiceOrder, { number: '#wo-nonumber' }),
        fill(detail.aria.openServiceOrder, { number: 'WO-1' }),
        fill(detail.aria.openSalesOrder, { number: 'SO-1' }),
      ])
      expect(screen.queryByText('SO-DONE')).not.toBeInTheDocument()
      expect(screen.queryByText('WO-DONE')).not.toBeInTheDocument()

      const [draftRow, noNumberRow, workshopRow, salesRow] = rows
      expect(within(draftRow).getByText(deCustomers.detail.orderTypes.sales)).toBeInTheDocument()
      expect(within(draftRow).getByTestId('status')).toHaveTextContent('DRAFT')
      expect(within(draftRow).getByText(formatDate('2026-03-02T10:00:00.000Z'))).toBeInTheDocument()
      expect(draftRow).toHaveTextContent(formatCurrency(0))
      expect(within(noNumberRow).getByText(deCustomers.detail.orderTypes.service)).toBeInTheDocument()
      expect(within(noNumberRow).getByTestId('status')).toHaveTextContent('SCHEDULED')
      expect(noNumberRow).toHaveTextContent(formatCurrency(0))
      expect(within(workshopRow).getByTestId('status')).toHaveTextContent('IN_PROGRESS')
      expect(workshopRow).toHaveTextContent(formatCurrency(116.5))
      expect(salesRow).toHaveTextContent(formatCurrency(100.5))
    })

    it('shows the empty state when every order is invoiced or there are none', () => {
      renderDetail(baseCustomer({ sales_orders: [{ id: 'so-done', order_number: 'SO-DONE', status: 'INVOICED', total_amount: 1, createdAt: '2026-03-01T10:00:00.000Z' }] }))
      openTab(detail.tabs.activeOrders)

      expect(screen.getByText(detail.tables.noActiveOrders)).toBeInTheDocument()
    })

    it('treats missing order lists as empty', () => {
      const customer = baseCustomer() as Partial<TestCustomer>
      delete customer.sales_orders
      delete customer.workshop_orders
      renderDetail(customer as TestCustomer)
      openTab(detail.tabs.activeOrders)

      expect(screen.getByText(detail.tables.noActiveOrders)).toBeInTheDocument()
    })

    it('opens the sales order or workshop order on click', () => {
      renderDetail(orderCustomer())
      openTab(detail.tabs.activeOrders)

      fireEvent.click(screen.getByRole('button', { name: fill(detail.aria.openSalesOrder, { number: 'SO-1' }) }))
      expect(mockNavigate).toHaveBeenLastCalledWith('/sales-orders/so-old')
      fireEvent.click(screen.getByRole('button', { name: fill(detail.aria.openServiceOrder, { number: 'WO-1' }) }))
      expect(mockNavigate).toHaveBeenLastCalledWith('/workshop/orders/wo-mid')
    })

    it('opens an order with Enter and Space but ignores other keys', () => {
      renderDetail(orderCustomer())
      openTab(detail.tabs.activeOrders)
      const salesRow = screen.getByRole('button', { name: fill(detail.aria.openSalesOrder, { number: 'SO-1' }) })
      const serviceRow = screen.getByRole('button', { name: fill(detail.aria.openServiceOrder, { number: 'WO-1' }) })

      fireEvent.keyDown(salesRow, { key: 'a' })
      expect(mockNavigate).not.toHaveBeenCalled()
      fireEvent.keyDown(salesRow, { key: 'Enter' })
      expect(mockNavigate).toHaveBeenLastCalledWith('/sales-orders/so-old')
      fireEvent.keyDown(serviceRow, { key: ' ' })
      expect(mockNavigate).toHaveBeenLastCalledWith('/workshop/orders/wo-mid')
      expect(mockNavigate).toHaveBeenCalledTimes(2)
    })
  })

  describe('invoices tab', () => {
    const invoiceCustomer = () =>
      baseCustomer({
        invoices: [
          { id: 'inv-1', invoice_number: 'RE-2026-0001', status: 'PAID', date: '2026-04-01T10:00:00.000Z', total_gross: '119.5' },
          { id: 'inv-2', invoice_number: null, status: 'DRAFT', date: '2026-04-02T10:00:00.000Z', total_gross: 'n/a' },
        ],
      })

    it('lists invoices with number or draft label, date, status and gross total', () => {
      renderDetail(invoiceCustomer())
      openTab(detail.tabs.invoices)

      const rows = within(screen.getByRole('tabpanel')).getAllByRole('button').filter((row) => row.getAttribute('aria-label'))
      expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
        fill(detail.aria.openInvoice, { number: 'RE-2026-0001' }),
        fill(detail.aria.openInvoice, { number: 'inv-2' }),
      ])
      expect(within(rows[0]).getByText('RE-2026-0001')).toBeInTheDocument()
      expect(within(rows[0]).getByText(formatDate('2026-04-01T10:00:00.000Z'))).toBeInTheDocument()
      expect(within(rows[0]).getByTestId('status')).toHaveTextContent('PAID')
      expect(rows[0]).toHaveTextContent(formatCurrency(119.5))
      expect(within(rows[1]).getByText(detail.tables.invoiceDraft)).toBeInTheDocument()
      expect(rows[1]).toHaveTextContent(formatCurrency(0))
    })

    it('opens an invoice on click, Enter and Space but not other keys', () => {
      renderDetail(invoiceCustomer())
      openTab(detail.tabs.invoices)
      const row = screen.getByRole('button', { name: fill(detail.aria.openInvoice, { number: 'RE-2026-0001' }) })

      fireEvent.click(row)
      fireEvent.keyDown(row, { key: 'Enter' })
      fireEvent.keyDown(row, { key: ' ' })
      fireEvent.keyDown(row, { key: 'x' })

      expect(mockNavigate).toHaveBeenCalledTimes(3)
      expect(mockNavigate).toHaveBeenNthCalledWith(1, '/sales/invoices/inv-1')
      expect(mockNavigate).toHaveBeenNthCalledWith(2, '/sales/invoices/inv-1')
      expect(mockNavigate).toHaveBeenNthCalledWith(3, '/sales/invoices/inv-1')
    })

    describe('history paging (AUT-2814)', () => {
      const makeInvoices = (from: number, count: number) =>
        Array.from({ length: count }, (_, i) => ({
          id: `inv-${from + i}`,
          invoice_number: `RE-2026-${String(from + i).padStart(4, '0')}`,
          status: 'PAID',
          date: '2026-04-01T10:00:00.000Z',
          total_gross: '10',
        }))
      const pagedCustomer = () =>
        baseCustomer({
          invoices: makeInvoices(1, 20),
          invoices_meta: { page: 1, pageSize: 20, totalCount: 34, pageCount: 2, hasMore: true },
        })

      it('names the total and loads the next page of invoices', async () => {
        vi.mocked(fetchWithAuth).mockResolvedValue({
          ok: true,
          json: async () => ({
            invoices: makeInvoices(21, 14),
            invoices_meta: { page: 2, pageSize: 20, totalCount: 34, pageCount: 2, hasMore: false },
          }),
        } as Response)
        renderDetail(pagedCustomer())
        openTab(detail.tabs.invoices)

        expect(screen.getByTestId('customer-invoices-count')).toHaveTextContent(
          fill(detail.tables.invoicesCount, { shown: '20', total: '34' }),
        )
        fireEvent.click(screen.getByRole('button', { name: detail.tables.invoicesLoadMore }))

        await waitFor(() =>
          expect(screen.getByTestId('customer-invoices-count')).toHaveTextContent(
            fill(detail.tables.invoicesCount, { shown: '34', total: '34' }),
          ),
        )
        expect(fetchWithAuth).toHaveBeenCalledWith('/api/customers/12345678-aaaa-bbbb?historyPage=2')
        expect(screen.queryByRole('button', { name: detail.tables.invoicesLoadMore })).not.toBeInTheDocument()
      })

      it('shows an error and keeps the button when loading more fails', async () => {
        vi.mocked(fetchWithAuth).mockResolvedValue({ ok: false, json: async () => ({}) } as Response)
        renderDetail(pagedCustomer())
        openTab(detail.tabs.invoices)

        fireEvent.click(screen.getByRole('button', { name: detail.tables.invoicesLoadMore }))

        expect(await screen.findByText(detail.tables.invoicesLoadFailed)).toBeInTheDocument()
        expect(screen.getByRole('button', { name: detail.tables.invoicesLoadMore })).toBeEnabled()
      })

      it('shows no load-more button when all invoices are loaded', () => {
        renderDetail(invoiceCustomer())
        openTab(detail.tabs.invoices)

        expect(screen.queryByRole('button', { name: detail.tables.invoicesLoadMore })).not.toBeInTheDocument()
      })
    })

    it('shows the empty state without invoices', () => {
      renderDetail(baseCustomer())
      openTab(detail.tabs.invoices)

      expect(screen.getByText(detail.tables.noRecentInvoices)).toBeInTheDocument()
      expect(screen.queryByTestId('customer-invoices-count')).not.toBeInTheDocument()
    })

    it('treats a missing invoice list as empty', () => {
      const customer = baseCustomer() as Partial<TestCustomer>
      delete customer.invoices
      renderDetail(customer as TestCustomer)
      openTab(detail.tabs.invoices)

      expect(screen.getByText(detail.tables.noRecentInvoices)).toBeInTheDocument()
    })
  })

  describe('vehicles tab', () => {
    it('lists vehicles by party role with validity and active or ended status', () => {
      renderDetail(baseCustomer({ vehicle_parties: [audiOwner, bmwPreviousOwner] }))
      openTab(detail.tabs.vehicles)

      const rows = within(screen.getByRole('tabpanel')).getAllByRole('button').filter((row) => row.getAttribute('aria-label'))
      expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
        fill(detail.aria.openVehicle, { make: 'Audi', model: 'A3' }),
        fill(detail.aria.openVehicle, { make: 'BMW', model: '320d' }),
      ])
      expect(within(rows[0]).getByText('Audi A3')).toBeInTheDocument()
      expect(within(rows[0]).getByText('W-1234AB')).toBeInTheDocument()
      expect(within(rows[0]).getByText('Halter')).toBeInTheDocument()
      expect(within(rows[0]).getByText(/01\.03\.2024/)).toBeInTheDocument()
      expect(within(rows[0]).getByText('Aktiv')).toBeInTheDocument()
      expect(within(rows[1]).getByText('Altbesitzer')).toBeInTheDocument()
      expect(within(rows[1]).getByText(/31\.12\.2023/)).toBeInTheDocument()
      expect(within(rows[1]).getByText('Beendet')).toBeInTheDocument()
      expect(within(rows[0]).getAllByText('—')).toHaveLength(1)
      expect(within(rows[1]).getAllByText('—')).toHaveLength(2)
    })

    it('lists a vehicle linked only through customer_id as owner, without a party row', () => {
      renderDetail(baseCustomer({ vehicles: [audi] }))
      openTab(detail.tabs.vehicles)

      const row = within(screen.getByRole('tabpanel')).getByRole('button', {
        name: fill(detail.aria.openVehicle, { make: 'Audi', model: 'A3' }),
      })
      expect(within(row).getByText('Halter')).toBeInTheDocument()
      expect(within(row).getByText('WAUZZZ8V1KA123456')).toBeInTheDocument()
      expect(within(row).getByText('Aktiv')).toBeInTheDocument()
    })

    it('opens a vehicle on click, Enter and Space but not other keys', () => {
      renderDetail(baseCustomer({ vehicle_parties: [audiOwner] }))
      openTab(detail.tabs.vehicles)
      const row = screen.getByRole('button', { name: fill(detail.aria.openVehicle, { make: 'Audi', model: 'A3' }) })

      fireEvent.click(row)
      fireEvent.keyDown(row, { key: 'Enter' })
      fireEvent.keyDown(row, { key: ' ' })
      fireEvent.keyDown(row, { key: 'x' })

      expect(mockNavigate).toHaveBeenCalledTimes(3)
      expect(mockNavigate).toHaveBeenCalledWith('/vehicles/veh-1')
    })

    it('shows vehicle rows as plain display without vehicle.read (ACCOUNTING)', () => {
      mockRole = 'ACCOUNTING'
      renderDetail(baseCustomer({ vehicle_parties: [audiOwner] }))
      openTab(detail.tabs.vehicles)

      const panel = within(screen.getByRole('tabpanel'))
      expect(panel.queryByRole('button', { name: fill(detail.aria.openVehicle, { make: 'Audi', model: 'A3' }) })).not.toBeInTheDocument()
      expect(panel.getByText('Audi A3')).toBeInTheDocument()
    })

    it('shows the empty state without vehicles', () => {
      renderDetail(baseCustomer())
      openTab(detail.tabs.vehicles)

      expect(screen.getByText(detail.tables.noVehiclesRegistered)).toBeInTheDocument()
    })

    it('treats a missing vehicle list as empty', () => {
      const customer = baseCustomer() as Partial<TestCustomer>
      delete customer.vehicles
      renderDetail(customer as TestCustomer)
      openTab(detail.tabs.vehicles)

      expect(screen.getByText(detail.tables.noVehiclesRegistered)).toBeInTheDocument()
    })
  })

  describe('consent tab', () => {
    it('passes the customer id, email and phone to the consent panel', () => {
      renderDetail(baseCustomer())
      openTab(deCustomers.consent.tab)

      expect(JSON.parse(screen.getByTestId('consent-panel').textContent ?? '')).toEqual({
        customerId: '12345678-aaaa-bbbb',
        contactEmail: 'john.doe@example.com',
        contactPhone: baseCustomer().phone,
      })
    })
  })

  describe('start service', () => {
    it('shows a message and no vehicle dialog for a member with orders but without vehicle.create', () => {
      mockPermissions = ['customer.read', 'workshop.order.create']
      renderDetail(baseCustomer())

      fireEvent.click(screen.getByRole('button', { name: detail.startService }))

      expect(toast.error).toHaveBeenCalledWith(detail.noVehicleForService)
      expect(screen.queryByTestId('vehicle-dialog-customer-id')).not.toBeInTheDocument()
    })

    it('opens the vehicle dialog for a customer without vehicle and no error toast', () => {
      renderDetail(baseCustomer())

      fireEvent.click(screen.getByRole('button', { name: detail.startService }))

      expect(toast.error).not.toHaveBeenCalled()
      expect(screen.getByTestId('vehicle-dialog-customer-id')).toHaveTextContent('12345678-aaaa-bbbb')
      expect(screen.queryByTestId('start-service')).not.toBeInTheDocument()
    })

    it('opens the service dialog with the new vehicle after the vehicle is saved', () => {
      renderDetail(baseCustomer())

      fireEvent.click(screen.getByRole('button', { name: detail.startService }))
      fireEvent.click(screen.getByRole('button', { name: 'save-vehicle' }))

      expect(JSON.parse(screen.getByTestId('start-service-props').textContent ?? '')).toEqual({
        vehicleId: 'veh-new',
      })
    })

    it('opens the vehicle dialog from the vehicles tab without the service dialog', () => {
      renderDetail(baseCustomer())
      openTab(detail.tabs.vehicles)

      fireEvent.click(screen.getByRole('button', { name: detail.addVehicle }))
      expect(screen.getByTestId('vehicle-dialog-customer-id')).toHaveTextContent('12345678-aaaa-bbbb')
      fireEvent.click(screen.getByRole('button', { name: 'save-vehicle' }))

      expect(screen.queryByTestId('start-service')).not.toBeInTheDocument()
    })

    it('starts the service dialog directly for a single vehicle', () => {
      renderDetail(baseCustomer({ vehicles: [audi] }))

      fireEvent.click(screen.getByRole('button', { name: detail.startService }))

      expect(screen.queryByText(detail.selectVehicleTitle)).not.toBeInTheDocument()
      expect(JSON.parse(screen.getByTestId('start-service-props').textContent ?? '')).toEqual({
        vehicleId: 'veh-1',
      })
    })

    it('keeps the service dialog open until it closes', () => {
      renderDetail(baseCustomer({ vehicles: [audi] }))
      fireEvent.click(screen.getByRole('button', { name: detail.startService }))

      fireEvent.click(screen.getByRole('button', { name: 'keep-open' }))
      expect(screen.getByTestId('start-service')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'close-service' }))
      expect(screen.queryByTestId('start-service')).not.toBeInTheDocument()
    })

    it('lets the user pick one of several vehicles, then starts the service for it', async () => {
      renderDetail(baseCustomer({ vehicles: [audi, bmwNoPlate] }))

      fireEvent.click(screen.getByRole('button', { name: detail.startService }))

      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText(detail.selectVehicleTitle)).toBeInTheDocument()
      expect(screen.queryByTestId('start-service')).not.toBeInTheDocument()
      expect(
        within(dialog).getByText(fill(detail.vehicleSummary, { vin: 'WAUZZZ8V1KA123456', plate: 'W-1234AB' })),
      ).toBeInTheDocument()
      expect(
        within(dialog).getByText(fill(detail.vehicleSummary, { vin: detail.notAvailable, plate: detail.notAvailable })),
      ).toBeInTheDocument()

      fireEvent.click(
        within(dialog).getByRole('button', {
          name: fill(detail.aria.selectVehicle, {
            description: '2018 BMW 320d',
            vin: detail.notAvailable,
            plate: detail.notAvailable,
          }),
        }),
      )

      await waitFor(() => expect(screen.queryByText(detail.selectVehicleTitle)).not.toBeInTheDocument())
      expect(JSON.parse(screen.getByTestId('start-service-props').textContent ?? '')).toEqual({
        vehicleId: 'veh-2',
      })
    })
  })

  describe('activity tab (default)', () => {
    it('selects the Verlauf tab by default and renders timeline items with record links', () => {
      asMock(customersApi.useCustomerActivity).mockReturnValue({
        data: {
          pages: [
            {
              data: [
                {
                  id: 'inv-1',
                  type: 'invoice',
                  occurred_at: '2026-11-05T10:00:00.000Z',
                  title: 'RE-2026-0001',
                  ref_id: 'inv-1',
                  ref_link: '/sales/invoices/inv-1',
                  summary: { status: 'FINALIZED', total_gross: 240 },
                },
              ],
              meta: { nextCursor: null, hasNextPage: false, limit: 25 },
            },
          ],
          pageParams: [undefined],
        },
        isLoading: false,
        isError: false,
        refetch: vi.fn(),
        hasNextPage: false,
        isFetchingNextPage: false,
        fetchNextPage: vi.fn(),
      })

      renderDetail(baseCustomer())

      expect(screen.getByRole('tab', { name: deCustomers.detail.tabs.activity })).toHaveAttribute('aria-selected', 'true')
      expect(screen.queryByText('Eintrag öffnen')).toBeNull()
      expect(screen.getByRole('link', { name: 'RE-2026-0001' })).toHaveAttribute('href', '/sales/invoices/inv-1')
    })

    it('toggles the Rechnungen filter chip and passes invoice,credit_note to useCustomerActivity', () => {
      renderDetail(baseCustomer())

      const invoicesChip = screen.getByRole('button', { name: deCustomers.activity.filters.invoices })
      expect(invoicesChip).toHaveAttribute('aria-pressed', 'false')

      fireEvent.click(invoicesChip)

      expect(invoicesChip).toHaveAttribute('aria-pressed', 'true')
      expect(customersApi.useCustomerActivity).toHaveBeenLastCalledWith('12345678-aaaa-bbbb', ['invoice', 'credit_note'])
    })

    it('renders error state with retry button when activity fetch fails', () => {
      const refetch = vi.fn()
      asMock(customersApi.useCustomerActivity).mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: true,
        refetch,
        hasNextPage: false,
        isFetchingNextPage: false,
        fetchNextPage: vi.fn(),
      })

      renderDetail(baseCustomer())

      expect(screen.getByText(deCustomers.activity.loadFailed)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: deCustomers.activity.retry }))
      expect(refetch).toHaveBeenCalledTimes(1)
    })

    it('renders localized enum labels for consent, audit, and email items instead of raw wire values', () => {
      asMock(customersApi.useCustomerActivity).mockReturnValue({
        data: {
          pages: [
            {
              data: [
                {
                  id: 'con-1',
                  type: 'consent',
                  occurred_at: '2026-11-05T12:00:00.000Z',
                  title: 'NEWSLETTER (EMAIL)',
                  ref_id: 'con-1',
                  ref_link: '/customers/12345678-aaaa-bbbb?tab=consent',
                  summary: { purpose: 'NEWSLETTER', channel: 'EMAIL', status: 'GRANTED' },
                },
                {
                  id: 'aud-1',
                  type: 'audit',
                  occurred_at: '2026-11-05T11:00:00.000Z',
                  title: 'UPDATE',
                  ref_id: 'aud-1',
                  ref_link: null,
                  summary: { action: 'UPDATE', changed_fields: ['phone', 'phone_digits', 'address_country', 'updatedAt'], diff: { phone: { before: 'OLD-VALUE-X1', after: 'NEW-VALUE-X2' } } },
                },
                {
                  id: 'mail-1',
                  type: 'email',
                  occurred_at: '2026-11-05T10:00:00.000Z',
                  title: '',
                  ref_id: 'mail-1',
                  ref_link: null,
                  summary: { subject: 'Ihr Fahrzeug ist abholbereit', template_id: 'customer.order_ready', status: 'SENT' },
                },
              ],
              meta: { nextCursor: null, hasNextPage: false, limit: 25 },
            },
          ],
          pageParams: [undefined],
        },
        isLoading: false,
        isError: false,
        refetch: vi.fn(),
        hasNextPage: false,
        isFetchingNextPage: false,
        fetchNextPage: vi.fn(),
      })

      renderDetail(baseCustomer())

      expect(screen.getByText('Newsletter (E-Mail)')).toBeInTheDocument()
      expect(screen.getAllByTestId('status').map((el) => el.textContent)).toContain('GRANTED')
      expect(formatStatusLabel('GRANTED')).toBe('Erteilt')
      expect(formatStatusLabel('SOFT_OPT_IN')).toBe('Bestandskunden-Ausnahme')
      expect(screen.queryByText('NEWSLETTER (EMAIL)')).not.toBeInTheDocument()

      expect(screen.getByText('Aktualisiert')).toBeInTheDocument()
      expect(screen.queryByText('UPDATE')).not.toBeInTheDocument()
      expect(screen.getByText('Telefon · Land')).toBeInTheDocument()
      expect(screen.queryByText(/VALUE-X/)).not.toBeInTheDocument()

      expect(screen.getByText('Auftrag abholbereit')).toBeInTheDocument()
      expect(screen.queryByText('customer.order_ready')).not.toBeInTheDocument()
    })
  })
})
