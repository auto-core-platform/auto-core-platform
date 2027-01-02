vi.mock('@/components/tasks/RecordTasksCard', () => ({ RecordTasksCard: () => null }))
vi.mock('@/components/online-booking/OpenBookingRequestsHint', () => ({ OpenBookingRequestsHint: () => null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', async (original) => ({
  ...await original<typeof import('@/api/auth-session')>(),
  useAuthSession: () => ({ data: { effectiveCapabilities: { nova: true, pickerl57a: true, kaufvertragAt: true, willhabenExport: true } } }),
}))
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { toast } from 'sonner'
import * as vehiclesApi from '@/api/vehicles'
import { formatCurrency as formatCurrencyRaw } from '@/lib/utils'
import { formatDate } from '@/lib/format'
import { deVehicles } from '@/test/de-vehicles'
import VehicleDetail from './VehicleDetail'

const navigateMock = vi.fn()

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/vehicles')
vi.mock('@/api/vehicle-lifecycle', () => ({ useReactivateVehicle: () => ({ mutateAsync: vi.fn() }) }))
vi.mock('@/features/tyre-storage/TyreSetsSummary', () => ({
  TyreSetsSummary: ({ vehicleId, customerId }: { vehicleId: string; customerId: string }) => (
    <div data-testid='tyre-sets'>{`${vehicleId}|${customerId}`}</div>
  ),
}))
vi.mock('@/features/tyre-storage/TransferTyreSetsPrompt', () => ({
  TransferTyreSetsPrompt: ({ transfer }: { transfer: { fromId: string; toId: string } | null }) =>
    transfer ? <div data-testid='tyre-transfer'>{`${transfer.fromId}>${transfer.toId}`}</div> : null,
}))
vi.mock('./VehicleMileageSection', () => ({ VehicleMileageSection: () => null }))
vi.mock('./VehicleDeclinedWork', () => ({ VehicleDeclinedWork: () => null }))
vi.mock('./VehicleNoticesSection', () => ({
  VehicleNoticesSection: ({ vehicleId }: { vehicleId: string }) => <div data-testid='notices-section'>{vehicleId}</div>,
}))
vi.mock('./VehiclePartiesSection', () => ({
  VehiclePartiesSection: () => <div data-testid='vehicle-parties' />,
}))
vi.mock('@/components/vehicles/VehiclePickerlSection', () => ({
  VehiclePickerlSection: (props: { vehicleId: string; pickerlDue?: unknown }) => (
    <div data-testid='pickerl'>{JSON.stringify(props)}</div>
  ),
}))
vi.mock('@/components/vehicles/VehicleGewaehrleistungSection', () => ({
  VehicleGewaehrleistungSection: ({ sales }: { sales: unknown[] }) => (
    <div data-testid='gewaehrleistung'>{JSON.stringify(sales)}</div>
  ),
}))
vi.mock('@/components/vehicles/VehicleRegulatorySection', () => ({
  VehicleRegulatorySection: ({
    mode,
    values,
    onChange,
    renderInlineField,
  }: {
    mode: string
    values: unknown
    onChange: (patch: Record<string, unknown>) => void
    renderInlineField: (
      field: string,
      label: string,
      value: string,
      onSave: (next: string) => Promise<void>,
    ) => React.ReactNode
  }) => (
    <div data-testid='regulatory'>
      <span data-testid='regulatory-props'>{JSON.stringify({ mode, values })}</span>
      <button type='button' onClick={() => onChange({ typenschein_no: 'TS-1' })}>
        regulatory-change
      </button>
      {renderInlineField('typenschein_no', 'Typenschein-Feld', 'TS-0', async () => undefined)}
    </div>
  ),
}))
vi.mock('@/components/vehicles/VehicleDialog', () => ({
  VehicleDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid='vehicle-dialog' /> : null,
}))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({
    value,
    onChange,
  }: {
    value: { id: string } | null
    onChange: (customer: unknown) => void
  }) => (
    <div>
      <span data-testid='customer-search-value'>{value?.id ?? 'none'}</span>
      <button
        type='button'
        onClick={() =>
          onChange({ id: 'cust-new', type: 'PRIVATE', first_name: 'Neu', last_name: 'Kunde' })
        }
      >
        pick-customer
      </button>
    </div>
  ),
}))
vi.mock('@/components/workshop/WorkshopOrderIntakeDialog', () => ({
  WorkshopOrderIntakeDialog: ({ open, initialVehicleId }: { open: boolean; initialVehicleId?: string }) =>
    open ? <div data-testid='start-service'>{initialVehicleId}</div> : null,
}))

const d = deVehicles.detail

/** toHaveTextContent collapses whitespace (incl. the no-break space of the currency format). */
const formatCurrency = (value: number) => formatCurrencyRaw(value).replace(/\s+/g, ' ')

const privateCustomer = {
  id: 'cust-1',
  type: 'PRIVATE',
  first_name: 'Max',
  last_name: 'Muster',
}

function makeVehicle(overrides: Record<string, unknown> = {}) {
  return {
    id: 'veh-12345678-abcd',
    year: 2019,
    make: 'Audi',
    model: 'A4',
    engine_code: 'DFGA',
    vin: 'WAUZZZ8K9DA000001',
    plate: 'W-12345X',
    customer: privateCustomer,
    sales_orders: [],
    workshop_orders: [],
    invoices: [],
    sales: [],
    ...overrides,
  }
}

const mutateAsync = vi.fn()
const ISO_DAY = expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)

function mockVehicleQuery(state: Record<string, unknown>) {
  vi.mocked(vehiclesApi.useVehicle).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    ...state,
  } as unknown as ReturnType<typeof vehiclesApi.useVehicle>)
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/vehicles/veh-12345678-abcd']}>
        <Routes>
          <Route path='/vehicles/:id' element={<VehicleDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function renderVehicle(overrides: Record<string, unknown> = {}) {
  mockVehicleQuery({ data: makeVehicle(overrides) })
  return renderPage()
}

function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })
}

describe('VehicleDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue({})
    vi.mocked(vehiclesApi.useUpdateVehicle).mockReturnValue({
      mutateAsync,
    } as unknown as ReturnType<typeof vehiclesApi.useUpdateVehicle>)
    vi.mocked(vehiclesApi.useResolveVehicleIdentity).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof vehiclesApi.useResolveVehicleIdentity>)
    vi.mocked(vehiclesApi.useVehicleIdentityLookup).mockReturnValue({
      data: { available: false, suggestion: null },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.useVehicleIdentityLookup>)
    vi.mocked(vehiclesApi.useVehicleParties).mockReturnValue({
      data: { data: [], suggested_bill_to: null },
    } as unknown as ReturnType<typeof vehiclesApi.useVehicleParties>)
  })

  afterEach(() => cleanup())

  it('offers the change history of the vehicle to a role with audit.read', () => {
    renderVehicle()

    expect(screen.getByTestId('audit-history-link')).toHaveAttribute(
      'href',
      '/settings/audit-logs?filter_entityType=Vehicle&filter_entityId=veh-12345678-abcd',
    )
  })

  it.each(['legacy_system:company_a', 'legacy_system:company_b'])('shows a single legacy vehicle number with its source %s as read-only text', (source_system) => {
    renderVehicle({ legacy_ids: [{ source_system, external_id: '00123' }] })

    expect(screen.getByText(`Alte Fahrzeugnr. (Vorsystem) — ${source_system}`)).toBeInTheDocument()
    fireEvent.click(screen.getByText('00123'))
    expect(screen.queryByRole('textbox', { name: /Alte Fahrzeugnr/ })).not.toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('shows separate legacy vehicle numbers for each source company', () => {
    renderVehicle({ legacy_ids: [
      { source_system: 'legacy_system:company_a', external_id: '00123' },
      { source_system: 'legacy_system:company_b', external_id: '00123' },
    ] })

    expect(screen.getByText('Alte Fahrzeugnr. (Vorsystem) — legacy_system:company_a')).toBeInTheDocument()
    expect(screen.getByText('Alte Fahrzeugnr. (Vorsystem) — legacy_system:company_b')).toBeInTheDocument()
    expect(screen.getAllByText('00123')).toHaveLength(2)
  })

  it.each([undefined, []])('hides legacy vehicle metadata when no numbers exist (%s)', (legacy_ids) => {
    renderVehicle({ legacy_ids })
    expect(screen.queryByText(/Alte Fahrzeugnr/)).not.toBeInTheDocument()
  })

  describe('load states', () => {
    it('requests the vehicle of the route id', () => {
      renderVehicle()
      expect(vehiclesApi.useVehicle).toHaveBeenCalledWith('veh-12345678-abcd')
    })

    // Regression: the loading state was a bare text block instead of a skeleton.
    it('WHEN the vehicle detail is loading THEN a Skeleton is shown instead of the loading text', async () => {
      mockVehicleQuery({ isLoading: true })
      const { container } = renderPage()
      expect(await screen.findByRole('status')).toHaveTextContent(d.loading)
      expect(container.querySelector('.animate-pulse')).not.toBeNull()
    })

    it('uses the translated fallback instead of raw Error.message on failed request', () => {
      mockVehicleQuery({ isError: true, error: new Error('Netzwerk down') })
      renderPage()
      expect(
        screen.getByText(d.loadFailed.replace('{{message}}', deVehicles.shared.unknownError)),
      ).toBeInTheDocument()
    })

    it('falls back to the unknown-error text when the error has no message', () => {
      mockVehicleQuery({ isError: true, error: null })
      renderPage()
      expect(
        screen.getByText(
          d.loadFailed.replace('{{message}}', deVehicles.shared.unknownError),
        ),
      ).toBeInTheDocument()
    })

    it('shows not-found when the query returns no vehicle', () => {
      mockVehicleQuery({ data: undefined })
      renderPage()
      expect(screen.getByText(d.notFound)).toBeInTheDocument()
    })
  })

  describe('header', () => {
    it('shows title, plate badge and VIN instead of an id fragment', () => {
      renderVehicle()
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('2019 Audi A4')
      expect(screen.getByText(d.vinLabel.replace('{{vin}}', 'WAUZZZ8K9DA000001'))).toBeInTheDocument()
      expect(screen.queryByText(/^ID: /)).not.toBeInTheDocument()
      expect(screen.getAllByText('W-12345X').length).toBeGreaterThan(0)
    })

    it('copies the VIN and confirms with a toast', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.copyVinAria }))
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('WAUZZZ8K9DA000001'))
      expect(toast.success).toHaveBeenCalledWith(d.vinCopied)
    })

    it('reports a failed VIN copy with an error toast', async () => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true })
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.copyVinAria }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(d.vinCopyFailed))
    })

    it('omits VIN and copy button when the vehicle has no VIN', () => {
      renderVehicle({ vin: null })
      expect(screen.queryByRole('button', { name: d.copyVinAria })).not.toBeInTheDocument()
    })

    it('omits the plate badge when the vehicle has no plate', () => {
      renderVehicle({ plate: null })
      expect(screen.queryByText('W-12345X')).not.toBeInTheDocument()
    })

    it('navigates back from the back button', () => {
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.aria.goBack }))
      expect(navigateMock).toHaveBeenCalledWith(-1)
    })

    it('opens the edit dialog', () => {
      renderVehicle()
      expect(screen.queryByTestId('vehicle-dialog')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: d.editVehicle }))
      expect(screen.getByTestId('vehicle-dialog')).toBeInTheDocument()
    })
  })

  describe('vehicle info card', () => {
    it('shows the editable field values', () => {
      renderVehicle()
      expect(screen.getByText('2019')).toBeInTheDocument()
      expect(screen.getByText('DFGA')).toBeInTheDocument()
      expect(screen.getByText('Audi')).toBeInTheDocument()
      expect(screen.getByText('A4')).toBeInTheDocument()
      expect(screen.getByText('WAUZZZ8K9DA000001')).toBeInTheDocument()
      for (const label of [d.year, d.engine, d.make, d.model, d.vin, d.plate]) {
        expect(screen.getByText(label)).toBeInTheDocument()
      }
    })

    it('shows the empty texts for missing engine code, FIN and plate only', () => {
      renderVehicle({ engine_code: null, vin: null, plate: null })
      expect(screen.getByText(d.empty.engineCode)).toBeInTheDocument()
      expect(screen.getByText(d.empty.vin)).toBeInTheDocument()
      expect(screen.getByText(d.empty.plate)).toBeInTheDocument()
    })

    it('passes the pickerl due data and the sales to the sub sections', () => {
      renderVehicle({
        pickerl_due: { status: 'OK' },
        sales: [{ id: 'sale-1' }],
      })
      expect(JSON.parse(screen.getByTestId('pickerl').textContent ?? '')).toEqual({
        vehicleId: 'veh-12345678-abcd',
        pickerlDue: { status: 'OK' },
      })
      expect(JSON.parse(screen.getByTestId('gewaehrleistung').textContent ?? '')).toEqual([
        { id: 'sale-1' },
      ])
    })

    it('defaults the gewaehrleistung sales to an empty list', () => {
      renderVehicle({ sales: undefined })
      expect(screen.getByTestId('gewaehrleistung')).toHaveTextContent('[]')
    })

    it('shows the tyre sets summary only when a customer is assigned', () => {
      renderVehicle()
      expect(screen.getByTestId('tyre-sets')).toHaveTextContent('veh-12345678-abcd|cust-1')
      cleanup()
      renderVehicle({ customer: null })
      expect(screen.queryByTestId('tyre-sets')).not.toBeInTheDocument()
    })

    it('maps the regulatory values (date cut to day, missing values to null)', () => {
      renderVehicle({
        first_registration_date: '2020-05-17T00:00:00.000Z',
        co2_wltp_g_km: 120,
        typenschein_no: 'TS-9',
        nova_class: 'M1',
      })
      expect(JSON.parse(screen.getByTestId('regulatory-props').textContent ?? '')).toEqual({
        mode: 'inline',
        values: {
          first_registration_date: '2020-05-17',
          co2_wltp_g_km: 120,
          co2_nedc_g_km: null,
          typenschein_no: 'TS-9',
          nova_class: 'M1',
          emission_class: null,
        },
      })
    })

    it('maps an unset first registration date to null', () => {
      renderVehicle()
      const { values } = JSON.parse(screen.getByTestId('regulatory-props').textContent ?? '')
      expect(values.first_registration_date).toBeNull()
    })

    it('renders regulatory inline fields through InlineEdit with the label as aria label', () => {
      renderVehicle()
      const regulatory = screen.getByTestId('regulatory')
      expect(within(regulatory).getByText('Typenschein-Feld')).toBeInTheDocument()
      expect(within(regulatory).getByText('TS-0')).toBeInTheDocument()
    })

    it('saves a regulatory patch and confirms with a toast', async () => {
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: 'regulatory-change' }))
      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          id: 'veh-12345678-abcd',
          data: { typenschein_no: 'TS-1' },
        }),
      )
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(d.updated))
    })

    it('reports a failed regulatory save with an error toast and no unhandled rejection', async () => {
      mutateAsync.mockRejectedValue(new Error('boom'))
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: 'regulatory-change' }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(d.updateFailed))
      expect(toast.success).not.toHaveBeenCalled()
    })
  })

  describe('inline field saves', () => {
    async function editField(ariaLabel: string, currentValue: string, nextValue: string) {
      fireEvent.click(screen.getByText(currentValue))
      const input = await screen.findByLabelText(ariaLabel)
      fireEvent.change(input, { target: { value: nextValue } })
      fireEvent.keyDown(input, { key: 'Enter' })
    }

    it('saves a text field with the new value', async () => {
      renderVehicle()
      await editField(d.aria.make, 'Audi', 'BMW')
      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          id: 'veh-12345678-abcd',
          data: { make: 'BMW' },
        }),
      )
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(d.updated))
    })

    it('saves each text field under its own key', async () => {
      renderVehicle()
      await editField(d.aria.engineCode, 'DFGA', 'CAGA')
      await waitFor(() =>
        expect(mutateAsync).toHaveBeenLastCalledWith({
          id: 'veh-12345678-abcd',
          data: { engine_code: 'CAGA' },
        }),
      )
    })

    it('saves the year as a number', async () => {
      renderVehicle()
      await editField(d.aria.year, '2019', '2021')
      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          id: 'veh-12345678-abcd',
          data: { year: 2021 },
        }),
      )
    })

    it.each(['1899', String(new Date().getFullYear() + 2), '20.5', 'abc', ''])(
      'keeps the field open with the range text for the invalid year "%s", without calling the API',
      async (badYear) => {
        renderVehicle()
        await editField(d.aria.year, '2019', badYear)
        const max = String(new Date().getFullYear() + 1)
        expect(await screen.findByRole('alert')).toHaveTextContent(
          deVehicles.dialog.yearRange.replace('{{min}}', '1900').replace('{{max}}', max),
        )
        expect(screen.getByLabelText(d.aria.year)).toHaveValue(badYear)
        expect(mutateAsync).not.toHaveBeenCalled()
      },
    )

    it('accepts the year range borders', async () => {
      renderVehicle()
      await editField(d.aria.year, '2019', '1900')
      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          id: 'veh-12345678-abcd',
          data: { year: 1900 },
        }),
      )
    })

    it('reports a failed field save with an error toast', async () => {
      mutateAsync.mockRejectedValue(new Error('boom'))
      renderVehicle()
      await editField(d.aria.make, 'Audi', 'BMW')
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(d.updateFailed))
      expect(toast.success).not.toHaveBeenCalled()
    })
  })

  describe('customer', () => {
    it('links to the assigned customer by name', () => {
      renderVehicle()
      const link = screen.getByRole('link', { name: 'Max Muster' })
      expect(link).toHaveAttribute('href', '/customers/cust-1')
    })

    it('uses the company name for company customers', () => {
      renderVehicle({
        customer: { ...privateCustomer, type: 'COMPANY', company_name: 'Muster GmbH' },
      })
      expect(screen.getByRole('link', { name: 'Muster GmbH' })).toBeInTheDocument()
    })

    it('falls back to the person name for a company without company name', () => {
      renderVehicle({ customer: { ...privateCustomer, type: 'COMPANY', company_name: null } })
      expect(screen.getByRole('link', { name: 'Max Muster' })).toBeInTheDocument()
    })

    it('shows unassigned without a customer', () => {
      renderVehicle({ customer: null })
      expect(screen.getByText(deVehicles.shared.unassigned)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Max Muster' })).not.toBeInTheDocument()
    })

    it('opens the change dialog with the current customer preselected', () => {
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      expect(screen.getByText(d.changeCustomerDialog.title)).toBeInTheDocument()
      expect(screen.getByTestId('customer-search-value')).toHaveTextContent('cust-1')
    })

    it('names open orders of the previous holder with links once another customer is picked', () => {
      renderVehicle({
        workshop_orders: [
          { id: 'wo-open', order_number: 'WO-2026-0003', status: 'IN_PROGRESS', createdAt: '2026-02-01T10:00:00.000Z', customer_id: 'cust-1' },
          { id: 'wo-done', order_number: 'WO-2026-0001', status: 'INVOICED', createdAt: '2026-01-01T10:00:00.000Z', customer_id: 'cust-1' },
          { id: 'wo-new', order_number: 'WO-2026-0004', status: 'IN_PROGRESS', createdAt: '2026-02-02T10:00:00.000Z', customer_id: 'cust-new' },
          { id: 'wo-other', order_number: 'WO-2026-0005', status: 'IN_PROGRESS', createdAt: '2026-02-03T10:00:00.000Z', customer_id: 'cust-other' },
        ],
      })
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))
      const notice = screen.getByRole('status')
      expect(notice).toHaveTextContent('1 offener Vorgang bleibt beim bisherigen Halter')
      expect(within(notice).getByRole('link', { name: 'WO-2026-0003' })).toHaveAttribute('href', '/workshop/orders/wo-open')
      expect(within(notice).queryByRole('link', { name: 'WO-2026-0001' })).not.toBeInTheDocument()
      expect(within(notice).queryByRole('link', { name: 'WO-2026-0004' })).not.toBeInTheDocument()
      expect(within(notice).queryByRole('link', { name: 'WO-2026-0005' })).not.toBeInTheDocument()
    })

    it('shows no extra notice without open orders', () => {
      renderVehicle({ workshop_orders: [], sales_orders: [] })
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('shows no summary and disables saving with a reason while the holder is unchanged', () => {
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      expect(screen.queryByTestId('owner-handover-summary')).not.toBeInTheDocument()
      const save = screen.getByRole('button', { name: d.changeCustomerDialog.save })
      expect(save).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(d.changeCustomerDialog.sameOwner)
    })

    it('shows the summary once another holder is picked', () => {
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))
      expect(screen.getByTestId('owner-handover-summary')).toBeInTheDocument()
      expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    })

    it('saves a newly picked customer, confirms and closes', async () => {
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomerDialog.save }))
      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          id: 'veh-12345678-abcd',
          data: { customer_id: 'cust-new', owner_valid_from: ISO_DAY },
        }),
      )
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(d.customerUpdated))
      expect(screen.getByTestId('tyre-transfer')).toHaveTextContent(/>cust-new$/)
      await waitFor(() =>
        expect(screen.queryByText(d.changeCustomerDialog.title)).not.toBeInTheDocument(),
      )
    })

    it('names the fields the change of holder cleared (AUT-4284)', async () => {
      mutateAsync.mockResolvedValue({ cleared_custom_fields: [{ key: 'flotte', label: 'Flottennummer', label_en: null }] })
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomerDialog.save }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(d.customerUpdated, { description: 'Geleerte Felder: Flottennummer', duration: 10_000 }))
    })

    it.each([
      ['ends the listed payer by default', false, {}],
      ['keeps the payer when chosen', true, { keep_party_ids: ['party-bill'] }],
    ] as const)('%s on an owner change (AUT-4697)', async (_name, keep, extra) => {
      const party = (id: string, role: string, last_name: string) => ({
        id,
        role,
        is_active: true,
        valid_from: null,
        customer: { id: `cust-${id}`, type: 'PRIVATE', first_name: 'Erika', last_name, company_name: null },
      })
      vi.mocked(vehiclesApi.useVehicleParties).mockReturnValue({
        data: { data: [party('party-bill', 'BILL_TO', 'Zahlt'), party('party-warranty', 'WARRANTY_PROVIDER', 'Garant')], suggested_bill_to: null },
      } as unknown as ReturnType<typeof vehiclesApi.useVehicleParties>)
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))

      const list = screen.getByTestId('handover-parties')
      expect(list).toHaveTextContent('Erika Zahlt')
      expect(list).not.toHaveTextContent('Erika Garant')
      if (keep) fireEvent.click(within(list).getByRole('checkbox'))
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomerDialog.save }))

      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          id: 'veh-12345678-abcd',
          data: { customer_id: 'cust-new', owner_valid_from: ISO_DAY, ...extra },
        }),
      )
    })

    it.each([
      ['names the payer that ends although the earlier holder was removed', true],
      ['names nothing for the first holder of a car', false],
    ])('%s (AUT-4697)', (_name, hadHolder) => {
      const payer = {
        id: 'party-bill',
        role: 'BILL_TO',
        is_active: true,
        valid_from: null,
        customer: { id: 'cust-bill', type: 'PRIVATE', first_name: 'Erika', last_name: 'Zahlt', company_name: null },
      }
      const former = { ...payer, id: 'party-former', role: 'OWNER', is_active: false, valid_to: '2025-01-01' }
      vi.mocked(vehiclesApi.useVehicleParties).mockReturnValue({
        data: { data: hadHolder ? [former, payer] : [payer], suggested_bill_to: null },
      } as unknown as ReturnType<typeof vehiclesApi.useVehicleParties>)
      renderVehicle({ customer: null, inventory_role: 'CUSTOMER' })
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))

      if (hadHolder) expect(screen.getByTestId('handover-parties')).toHaveTextContent('Erika Zahlt')
      else expect(screen.queryByTestId('handover-parties')).not.toBeInTheDocument()
    })

    it('unassigns the customer with a null customer_id', async () => {
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomerDialog.unassign }))
      expect(screen.getByTestId('customer-search-value')).toHaveTextContent('none')
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomerDialog.save }))
      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith({
          id: 'veh-12345678-abcd',
          data: { customer_id: null, owner_valid_from: ISO_DAY },
        }),
      )
    })

    it('disables unassign when no customer is selected', () => {
      renderVehicle({ customer: null })
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      expect(
        screen.getByRole('button', { name: d.changeCustomerDialog.unassign }),
      ).toBeDisabled()
    })

    it('keeps the dialog open and shows an error toast when saving fails', async () => {
      mutateAsync.mockRejectedValue(new Error('boom'))
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomerDialog.save }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(d.customerUpdateFailed))
      expect(screen.getByText(d.changeCustomerDialog.title)).toBeInTheDocument()
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('closes with cancel and starts from the current customer when reopened', async () => {
      renderVehicle()
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))
      expect(screen.getByTestId('customer-search-value')).toHaveTextContent('cust-new')
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomerDialog.cancel }))
      await waitFor(() =>
        expect(screen.queryByText(d.changeCustomerDialog.title)).not.toBeInTheDocument(),
      )
      fireEvent.click(screen.getByRole('button', { name: d.changeCustomer }))
      expect(screen.getByTestId('customer-search-value')).toHaveTextContent('cust-1')
    })
  })

  describe('service order', () => {
    it('asks for a customer first when none is assigned', () => {
      renderVehicle({ customer: null })
      fireEvent.click(screen.getByRole('button', { name: d.serviceOrder }))
      expect(toast.error).toHaveBeenCalledWith(d.serviceOrderNeedsCustomer)
      expect(screen.queryByTestId('start-service')).not.toBeInTheDocument()
    })

    it('opens the shared intake dialog for the vehicle', () => {
      renderVehicle()
      expect(screen.queryByTestId('start-service')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: d.serviceOrder }))
      expect(screen.getByTestId('start-service')).toHaveTextContent('veh-12345678-abcd')
    })
  })

  describe('active orders tab', () => {
    const salesOrders = [
      {
        id: 'so-aaaaaaaa-1',
        order_number: 'SO-2026-0001',
        status: 'CONFIRMED',
        total_amount: '1200.5',
        createdAt: '2026-01-10T10:00:00.000Z',
      },
      {
        id: 'so-bbbbbbbb-2',
        order_number: '',
        status: 'DRAFT',
        total_amount: 'oops',
        createdAt: '2026-03-01T10:00:00.000Z',
      },
      {
        id: 'so-invoiced-3',
        order_number: 'SO-2026-0003',
        status: 'INVOICED',
        total_amount: 50,
        createdAt: '2026-02-01T10:00:00.000Z',
      },
    ]
    const workshopOrders = [
      {
        id: 'wo-cccccccc-1',
        order_number: 'WO-2026-0001',
        status: 'IN_PROGRESS',
        createdAt: '2026-02-01T10:00:00.000Z',
        tasks: [
          { line_items: [{ quantity: 2, unit_price: '10.5' }, { quantity: 'x', unit_price: 5 }] },
          { lineItems: [{ qty: '3', unitPrice: 4 }] },
          {},
        ],
      },
      {
        id: 'wo-dddddddd-2',
        status: 'SCHEDULED',
        createdAt: '2026-01-20T10:00:00.000Z',
      },
      {
        id: 'wo-invoiced-3',
        order_number: 'WO-2026-0003',
        status: 'INVOICED',
        createdAt: '2026-04-01T10:00:00.000Z',
      },
    ]

    function activeRows() {
      return screen.getAllByRole('row').filter((row) => within(row).queryByRole('link'))
    }

    it('shows the empty state without active orders', () => {
      renderVehicle()
      expect(screen.getByText(d.tables.noActiveOrders)).toBeInTheDocument()
    })

    it('shows the column headers', () => {
      renderVehicle()
      for (const header of [
        d.tables.orderNumber,
        d.tables.type,
        d.tables.createdAt,
        d.tables.scheduledAt,
        d.tables.status,
        d.tables.total,
      ]) {
        expect(screen.getByRole('columnheader', { name: header })).toBeInTheDocument()
      }
    })

    it('lists non-invoiced sales and workshop orders, newest first', () => {
      renderVehicle({ sales_orders: salesOrders, workshop_orders: workshopOrders })
      const rows = activeRows()
      expect(rows.map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([
        '#so-bbbbb',
        'WO-2026-0001',
        '#wo-ddddd',
        'SO-2026-0001',
      ])
      expect(screen.queryByText(d.tables.noActiveOrders)).not.toBeInTheDocument()
      expect(screen.queryByText('SO-2026-0003')).not.toBeInTheDocument()
      expect(screen.queryByText('WO-2026-0003')).not.toBeInTheDocument()
    })

    it('shows type, date and totals per row', () => {
      renderVehicle({ sales_orders: salesOrders, workshop_orders: workshopOrders })
      const [draftSales, workshop, scheduled, confirmedSales] = activeRows().map((row) =>
        within(row).getAllByRole('cell'),
      )
      expect(draftSales[1]).toHaveTextContent(d.orderTypes.sales)
      expect(draftSales[2]).toHaveTextContent(formatDate('2026-03-01T10:00:00.000Z'))
      expect(draftSales[5]).toHaveTextContent(formatCurrency(0))
      expect(confirmedSales[5]).toHaveTextContent(formatCurrency(1200.5))
      expect(workshop[1]).toHaveTextContent(d.orderTypes.service)
      // 2*10.5 + ('x' -> 0)*5 + 3*4 = 33
      expect(workshop[5]).toHaveTextContent(formatCurrency(33))
      expect(scheduled[5]).toHaveTextContent(formatCurrency(0))
    })

    it('links each order number to its detail page, labelled per order type', () => {
      renderVehicle({ sales_orders: salesOrders, workshop_orders: workshopOrders })
      const salesLink = screen.getByRole('link', {
        name: d.aria.openSalesOrder.replace('{{number}}', 'SO-2026-0001'),
      })
      const serviceLink = screen.getByRole('link', {
        name: d.aria.openServiceOrder.replace('{{number}}', 'WO-2026-0001'),
      })
      expect(salesLink).toHaveAttribute('href', '/sales-orders/so-aaaaaaaa-1')
      expect(serviceLink).toHaveAttribute('href', '/workshop/orders/wo-cccccccc-1')
    })

    it('tolerates missing order lists', () => {
      renderVehicle({ sales_orders: undefined, workshop_orders: undefined })
      expect(screen.getByText(d.tables.noActiveOrders)).toBeInTheDocument()
    })
  })

  describe('invoice history tab', () => {
    const invoices = [
      {
        id: 'inv-1',
        invoice_number: 'RE-2026-0001',
        status: 'PAID',
        date: '2026-02-02T00:00:00.000Z',
        total_gross: '240.5',
      },
      {
        id: 'inv-2',
        invoice_number: null,
        status: 'DRAFT',
        date: '2026-02-03T00:00:00.000Z',
        total_gross: 'n/a',
      },
    ]

    it('shows the empty state without invoices', () => {
      renderVehicle()
      openTab(d.tabs.invoiceHistory)
      expect(screen.getByText(d.tables.noInvoices)).toBeInTheDocument()
      expect(
        screen.getByRole('columnheader', { name: d.tables.invoiceNumber }),
      ).toBeInTheDocument()
    })

    it('lists invoices with number, date and gross total', () => {
      renderVehicle({ invoices })
      openTab(d.tabs.invoiceHistory)
      const row = screen.getByRole('link', {
        name: d.aria.openInvoice.replace('{{number}}', 'RE-2026-0001'),
      }).closest('tr') as HTMLElement
      const cells = within(row).getAllByRole('cell')
      expect(cells[0]).toHaveTextContent('RE-2026-0001')
      expect(cells[1]).toHaveTextContent(formatDate('2026-02-02T00:00:00.000Z'))
      expect(cells[3]).toHaveTextContent(formatCurrency(240.5))
      expect(screen.queryByText(d.tables.noInvoices)).not.toBeInTheDocument()
    })

    it('shows draft invoices without number as draft and labels them with the id', () => {
      renderVehicle({ invoices })
      openTab(d.tabs.invoiceHistory)
      const row = screen.getByRole('link', {
        name: d.aria.openInvoice.replace('{{number}}', 'inv-2'),
      }).closest('tr') as HTMLElement
      const cells = within(row).getAllByRole('cell')
      expect(cells[0]).toHaveTextContent(deVehicles.shared.draft)
      expect(cells[3]).toHaveTextContent(formatCurrency(0))
    })

    it('links the invoice number to the invoice', () => {
      renderVehicle({ invoices })
      openTab(d.tabs.invoiceHistory)
      const link = screen.getByRole('link', {
        name: d.aria.openInvoice.replace('{{number}}', 'RE-2026-0001'),
      })
      expect(link).toHaveAttribute('href', '/sales/invoices/inv-1')
    })

    it('tolerates a missing invoice list', () => {
      renderVehicle({ invoices: undefined })
      openTab(d.tabs.invoiceHistory)
      expect(screen.getByText(d.tables.noInvoices)).toBeInTheDocument()
    })
  })

  describe('service orders tab', () => {
    const workshopOrders = [
      {
        id: 'wo-1',
        order_number: 'WO-2026-0001',
        status: 'COMPLETED',
        createdAt: '2026-01-05T10:00:00.000Z',
        tasks: [{ line_items: [{ quantity: 1, unit_price: 99.9 }] }],
      },
      {
        id: 'wo-2',
        status: 'INVOICED',
        createdAt: '2026-01-06T10:00:00.000Z',
      },
    ]

    it('shows the empty state without service orders', () => {
      renderVehicle()
      openTab(d.tabs.serviceOrders)
      expect(screen.getByText(d.tables.noServiceOrders)).toBeInTheDocument()
      expect(
        screen.getByRole('columnheader', { name: d.tables.serviceOrderNumber }),
      ).toBeInTheDocument()
    })

    it('lists all service orders including invoiced ones, in API order', () => {
      renderVehicle({ workshop_orders: workshopOrders })
      openTab(d.tabs.serviceOrders)
      const first = screen.getByRole('link', {
        name: d.aria.openServiceOrder.replace('{{number}}', 'WO-2026-0001'),
      }).closest('tr') as HTMLElement
      const second = screen.getByRole('link', {
        name: d.aria.openServiceOrder.replace('{{number}}', 'wo-2'),
      }).closest('tr') as HTMLElement
      const firstCells = within(first).getAllByRole('cell')
      expect(firstCells[0]).toHaveTextContent('WO-2026-0001')
      expect(firstCells[1]).toHaveTextContent(formatDate('2026-01-05T10:00:00.000Z'))
      expect(firstCells[4]).toHaveTextContent(formatCurrency(99.9))
      const secondCells = within(second).getAllByRole('cell')
      expect(secondCells[0]).toHaveTextContent('#wo-2')
      expect(secondCells[4]).toHaveTextContent(formatCurrency(0))
    })

    it('links the order number to the workshop order', () => {
      renderVehicle({ workshop_orders: workshopOrders })
      openTab(d.tabs.serviceOrders)
      const link = screen.getByRole('link', {
        name: d.aria.openServiceOrder.replace('{{number}}', 'WO-2026-0001'),
      })
      expect(link).toHaveAttribute('href', '/workshop/orders/wo-1')
    })

    it('tolerates a missing workshop order list', () => {
      renderVehicle({ workshop_orders: undefined })
      openTab(d.tabs.serviceOrders)
      expect(screen.getByText(d.tables.noServiceOrders)).toBeInTheDocument()
    })
  })
})
